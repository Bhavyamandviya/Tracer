import type { Claim, ClaimJudgment, Contradiction, CitationCheck, Emit, Finding, Passage, Report, SubQuestion, Usage } from "../types";
import { getPassage, searchCorpus } from "../corpus";
import { truncate } from "../text";

// Per-run context handed to every agent. It owns event emission, tool execution
// and the usage tally, so engines only describe *what* they do.

export class RunContext {
  private callSeq = 0;
  readonly read = new Map<string, Passage>(); // every passage any agent opened
  readonly claimed = new Set<string>(); // passages already used as evidence
  usage: Usage = { inputTokens: 0, outputTokens: 0, costUsd: 0 };
  llmCalls = 0;
  toolCalls = 0;

  constructor(
    readonly question: string,
    readonly emit: Emit,
    readonly signal: AbortSignal,
  ) {}

  thought(agent: string, text: string) {
    this.emit({ type: "agent.thought", agent, text });
  }

  addUsage(u: Usage) {
    this.llmCalls++;
    this.usage = {
      inputTokens: this.usage.inputTokens + u.inputTokens,
      outputTokens: this.usage.outputTokens + u.outputTokens,
      costUsd: this.usage.costUsd + u.costUsd,
    };
  }

  /** search_corpus tool: BM25 over passage text, headings and titles. */
  search(agent: string, query: string, k = 6) {
    const callId = `t${++this.callSeq}`;
    this.toolCalls++;
    this.emit({ type: "tool.call", agent, callId, tool: "search_corpus", input: { query } });
    const hits = searchCorpus(query, k);
    this.emit({
      type: "tool.result",
      agent,
      callId,
      summary: hits.length ? `${hits.length} passages, best: \u201c${truncate(hits[0].heading || hits[0].docTitle, 48)}\u201d` : "No matching passages",
      hits,
    });
    return hits;
  }

  /** read_passage tool: full text of one passage. */
  readPassage(agent: string, passageId: string) {
    const callId = `t${++this.callSeq}`;
    this.toolCalls++;
    this.emit({ type: "tool.call", agent, callId, tool: "read_passage", input: { passage_id: passageId } });
    const p = getPassage(passageId);
    if (!p) {
      this.emit({ type: "tool.result", agent, callId, summary: `Unknown passage ${passageId}`, isError: true });
      return undefined;
    }
    this.read.set(p.id, p);
    this.emit({
      type: "tool.result",
      agent,
      callId,
      summary: `${p.docTitle} \u203a ${p.heading || "intro"} (${p.text.split(" ").length} words)`,
      hits: [{ id: p.id, docTitle: p.docTitle, heading: p.heading, score: 1, snippet: truncate(p.text, 220) }],
    });
    return p;
  }

  checkAborted() {
    if (this.signal.aborted) throw new Error("Run cancelled");
  }
}

export interface CritiqueResult {
  judgments: ClaimJudgment[];
  contradictions: Contradiction[];
}

/** One implementation per engine. The orchestrator owns sequencing and events around these calls. */
export interface Engine {
  kind: "offline" | "claude";
  model?: string;
  plan(ctx: RunContext): Promise<SubQuestion[]>;
  research(ctx: RunContext, sq: SubQuestion): Promise<Finding[]>;
  write(ctx: RunContext, plan: SubQuestion[], findings: Map<string, Finding[]>): Promise<Report>;
  critique(ctx: RunContext, report: Report, checks: CitationCheck[]): Promise<CritiqueResult>;
}

export function allClaims(report: Report): Claim[] {
  return [...report.summary, ...report.sections.flatMap((s) => s.claims)];
}
