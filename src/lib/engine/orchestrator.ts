import type { Emit, Finding, RunStats } from "../types";
import { allClaims, type Engine, RunContext } from "./context";
import { checkCitations } from "./verify";
import { getPassage } from "../corpus";
import type { Passage } from "../types";

/** Snapshot passage text into the run log so a run stays readable even if the corpus changes. */
function sources(ids: Iterable<string>): Passage[] {
  return [...new Set(ids)].map((id) => getPassage(id)).filter((p): p is Passage => !!p);
}

// Planner -> N researchers in parallel -> writer -> citation verifier (code) -> critic.
// Each stage is wrapped in agent.started / agent.finished events, which is all the
// UI needs to draw the live graph.

export async function runPipeline(engine: Engine, question: string, emit: Emit, signal: AbortSignal) {
  const started = Date.now();
  const ctx = new RunContext(question, emit, signal);
  emit({ type: "run.started", question, engine: engine.kind, model: engine.model });

  try {
    // 1. Plan
    emit({ type: "agent.started", agent: "planner", role: "planner", label: "Planner", detail: "Breaks the question into angles" });
    const plan = await engine.plan(ctx);
    emit({ type: "plan", subquestions: plan });
    emit({ type: "agent.finished", agent: "planner", summary: `${plan.length} sub-questions` });

    // 2. Research, in parallel
    const findings = new Map<string, Finding[]>();
    await Promise.all(
      plan.map(async (sq) => {
        emit({ type: "agent.started", agent: sq.id, role: "researcher", label: sq.title, detail: sq.question });
        try {
          const fs = await engine.research(ctx, sq);
          findings.set(sq.id, fs);
          emit({ type: "findings", agent: sq.id, findings: fs });
          emit({ type: "agent.finished", agent: sq.id, summary: `${fs.length} findings` });
        } catch (err) {
          if (signal.aborted) throw err;
          // One failed researcher should not sink the run.
          findings.set(sq.id, []);
          emit({ type: "agent.finished", agent: sq.id, summary: `failed: ${(err as Error).message}` });
        }
      }),
    );
    ctx.checkAborted();

    // 3. Write
    emit({ type: "agent.started", agent: "writer", role: "writer", label: "Writer", detail: "Synthesizes a cited brief" });
    const report = await engine.write(ctx, plan, findings);
    emit({ type: "sources", passages: sources(allClaims(report).flatMap((c) => c.citations.map((x) => x.passageId))) });
    emit({ type: "report", report });
    const nClaims = allClaims(report).length;
    emit({ type: "agent.finished", agent: "writer", summary: `${nClaims} claims` });

    // 4. Verify every citation against the source text (deterministic, no LLM)
    emit({ type: "agent.started", agent: "verifier", role: "verifier", label: "Citation check", detail: "Finds each quote in its source" });
    const checks = checkCitations(report);
    emit({ type: "citations.checked", checks });
    const exact = checks.filter((c) => c.quoteStatus === "exact").length;
    emit({ type: "agent.finished", agent: "verifier", summary: `${exact}/${checks.length} quotes found word for word` });

    // 5. Critique
    emit({ type: "agent.started", agent: "critic", role: "critic", label: "Critic", detail: "Judges support, finds contradictions" });
    const critique = await engine.critique(ctx, report, checks);
    emit({
      type: "sources",
      passages: sources([...ctx.read.keys(), ...critique.contradictions.flatMap((x) => [x.a.passageId, x.b.passageId])]),
    });
    emit({ type: "critique", ...critique });
    const supported = critique.judgments.filter((j) => j.verdict === "supported").length;
    emit({
      type: "agent.finished",
      agent: "critic",
      summary: `${supported}/${nClaims} supported, ${critique.contradictions.length} ${critique.contradictions.length === 1 ? "contradiction" : "contradictions"}`,
    });

    const stats: RunStats = {
      durationMs: Date.now() - started,
      llmCalls: ctx.llmCalls,
      toolCalls: ctx.toolCalls,
      passagesRead: ctx.read.size,
      usage: ctx.usage,
    };
    emit({ type: "run.finished", stats });
  } catch (err) {
    emit({ type: "run.error", message: (err as Error).message || "Run failed" });
  }
}
