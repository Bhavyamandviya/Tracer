import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import type { Finding, Report, SubQuestion, Usage } from "../types";
import { getPassage, loadCorpus } from "../corpus";
import { truncate } from "../text";
import { allClaims, type Engine, RunContext } from "./context";

// Claude engine: the planner, writer and critic are single structured-output calls;
// each researcher is a tool-use loop over the corpus (search_corpus / read_passage /
// submit_findings). The orchestrator runs the researchers in parallel.

export const MODEL = process.env.TRACER_MODEL ?? "claude-opus-5-6";

// Claude Opus 5.6 list price, USD per million tokens. Used for the live cost meter.
const PRICE = { input: 4, output: 20, cacheRead: 0.4, cacheWrite: 5 };

let client: Anthropic | null = null;
const getClient = () => (client ??= new Anthropic());

// Server-side fallback: if the model declines for policy reasons, the API retries
// on its default fallback model inside the same call.
const COMMON = {
  model: MODEL,
  betas: ["server-side-fallback-2026-07-01"],
  fallbacks: "default" as const,
  thinking: { type: "adaptive" as const, display: "summarized" as const },
};

function usageOf(u: Anthropic.Beta.BetaUsage): Usage {
  const input = u.input_tokens ?? 0;
  const cacheRead = u.cache_read_input_tokens ?? 0;
  const cacheWrite = u.cache_creation_input_tokens ?? 0;
  const output = u.output_tokens ?? 0;
  return {
    inputTokens: input + cacheRead + cacheWrite,
    outputTokens: output,
    costUsd: (input * PRICE.input + cacheRead * PRICE.cacheRead + cacheWrite * PRICE.cacheWrite + output * PRICE.output) / 1e6,
  };
}

function emitThinking(ctx: RunContext, agent: string, content: Anthropic.Beta.BetaContentBlock[]) {
  for (const b of content) {
    if (b.type === "thinking" && b.thinking.trim()) ctx.thought(agent, truncate(b.thinking.trim(), 400));
    if (b.type === "text" && b.text.trim()) ctx.thought(agent, truncate(b.text.trim(), 400));
  }
}

function assertUsable(msg: { stop_reason: string | null }, agent: string) {
  if (msg.stop_reason === "refusal") throw new Error(`${agent}: the model declined this request`);
  if (msg.stop_reason === "max_tokens") throw new Error(`${agent}: output hit max_tokens`);
}

/** Structured-output call with one retry when the output misses the schema. */
async function structured<T extends z.ZodType>(
  ctx: RunContext,
  agent: string,
  schema: T,
  system: string,
  user: string,
  effort: "low" | "medium" | "high",
): Promise<z.infer<T>> {
  for (let attempt = 0; attempt < 2; attempt++) {
    ctx.checkAborted();
    let msg;
    try {
      msg = await getClient().beta.messages.parse(
        {
          ...COMMON,
          max_tokens: 16000,
          system,
          messages: [{ role: "user", content: user }],
          output_config: { effort, format: betaZodOutputFormat(schema) },
        },
        { signal: ctx.signal },
      );
    } catch (err) {
      // parse() throws a plain JSON error when the output could not be parsed; retry once.
      if (err instanceof Anthropic.APIError || attempt === 1) throw err;
      continue;
    }
    ctx.addUsage(usageOf(msg.usage));
    emitThinking(ctx, agent, msg.content.filter((b) => b.type === "thinking"));
    if ((msg.stop_reason as string) === "schema_enforcement_failed") continue;
    assertUsable(msg, agent);
    if (msg.parsed_output) return msg.parsed_output as z.infer<T>;
  }
  throw new Error(`${agent}: no valid structured output after retry`);
}

function corpusOutline(): string {
  return loadCorpus()
    .docs.map((d) => `- ${d.title} (${d.source})`)
    .join("\n");
}

// ---------- Planner ----------

const PlanSchema = z.object({
  subquestions: z.array(
    z.object({
      title: z.string().describe("2-4 word label"),
      question: z.string(),
      queries: z.array(z.string()).describe("1-3 keyword search queries"),
    }),
  ),
});

// ---------- Researcher tools ----------

const SubmitSchema = z.object({
  findings: z.array(z.object({ claim: z.string(), passage_id: z.string(), quote: z.string() })),
});

const RESEARCH_TOOLS: Anthropic.Beta.BetaTool[] = [
  {
    name: "search_corpus",
    description: "Keyword (BM25) search over every passage in the corpus. Returns passage ids, headings and short snippets.",
    strict: true,
    input_schema: {
      type: "object",
      properties: { query: { type: "string", description: "Keywords to search for" } },
      required: ["query"],
      additionalProperties: false,
    },
  },
  {
    name: "read_passage",
    description: "Return the full text of one passage. You must read a passage before quoting it.",
    strict: true,
    input_schema: {
      type: "object",
      properties: { passage_id: { type: "string", description: "Passage id, e.g. usage-pricing-benchmarks#2" } },
      required: ["passage_id"],
      additionalProperties: false,
    },
  },
  {
    name: "submit_findings",
    description:
      "Finish your research. Submit 2-4 findings. Each finding is one specific claim, the id of the passage that supports it, and a quote copied word for word from that passage.",
    strict: true,
    input_schema: {
      type: "object",
      properties: {
        findings: {
          type: "array",
          items: {
            type: "object",
            properties: {
              claim: { type: "string" },
              passage_id: { type: "string" },
              quote: { type: "string" },
            },
            required: ["claim", "passage_id", "quote"],
            additionalProperties: false,
          },
        },
      },
      required: ["findings"],
      additionalProperties: false,
    },
  },
];

const ResearchInput = {
  search_corpus: z.object({ query: z.string() }),
  read_passage: z.object({ passage_id: z.string() }),
};

// ---------- Writer / critic ----------

const CitationSchema = z.object({ passage_id: z.string(), quote: z.string() });
const ClaimSchema = z.object({ text: z.string(), citations: z.array(CitationSchema) });
const ReportSchema = z.object({
  title: z.string(),
  summary: z.array(ClaimSchema).describe("2-3 bottom-line claims"),
  sections: z.array(z.object({ heading: z.string(), claims: z.array(ClaimSchema) })),
});

const CritiqueSchema = z.object({
  judgments: z.array(
    z.object({ claim_id: z.string(), verdict: z.enum(["supported", "partial", "unsupported"]), note: z.string() }),
  ),
  contradictions: z.array(
    z.object({
      topic: z.string(),
      a: CitationSchema,
      b: CitationSchema,
      note: z.string(),
    }),
  ),
});

function passageBlock(ids: Iterable<string>): string {
  return [...new Set(ids)]
    .map((id) => getPassage(id))
    .filter((p) => !!p)
    .map((p) => `<passage id="${p!.id}" source="${p!.source}" title="${p!.docTitle}" heading="${p!.heading}">\n${p!.text}\n</passage>`)
    .join("\n");
}

export const claudeEngine: Engine = {
  kind: "claude",
  model: MODEL,

  async plan(ctx) {
    const out = await structured(
      ctx,
      "planner",
      PlanSchema,
      `You plan research for a team of parallel research agents. Split the user's question into 3 or 4 complementary sub-questions that, together, answer it. Each researcher can only search the document corpus below, so write sub-questions the corpus can answer and give each 1-3 keyword search queries.\n\nCorpus:\n${corpusOutline()}`,
      ctx.question,
      "low",
    );
    return out.subquestions.slice(0, 4).map<SubQuestion>((s, i) => ({
      id: `researcher-${i + 1}`,
      title: s.title,
      question: s.question,
      queries: s.queries.slice(0, 3),
    }));
  },

  async research(ctx, sq) {
    const agent = sq.id;
    const system =
      "You are one research agent on a team. Answer your sub-question using only the document corpus, through your tools. " +
      "Search, read the passages that look relevant, then call submit_findings. Each finding must quote, word for word, a passage you read with read_passage. " +
      "Prefer specific, numeric findings, and include a finding that cuts against the obvious answer if you see one. Keep it to about six tool calls.";
    const messages: Anthropic.Beta.BetaMessageParam[] = [
      {
        role: "user",
        content: `Overall question: ${ctx.question}\n\nYour sub-question: ${sq.question}\nSuggested searches: ${sq.queries.join(" | ")}`,
      },
    ];

    for (let turn = 0; turn < 10; turn++) {
      ctx.checkAborted();
      const msg = await getClient().beta.messages.create(
        { ...COMMON, max_tokens: 16000, system, tools: RESEARCH_TOOLS, messages, output_config: { effort: "low" } },
        { signal: ctx.signal },
      );
      ctx.addUsage(usageOf(msg.usage));
      emitThinking(ctx, agent, msg.content);

      if (msg.stop_reason === "end_turn") return [];
      if (msg.stop_reason !== "tool_use") {
        assertUsable(msg, agent);
        throw new Error(`${agent}: stopped early (${msg.stop_reason})`);
      }

      const calls = msg.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
      messages.push({ role: "assistant", content: msg.content });

      const submit = calls.find((c) => c.name === "submit_findings");
      if (submit) {
        const parsed = SubmitSchema.safeParse(submit.input);
        if (parsed.success) {
          ctx.emit({ type: "tool.call", agent, callId: submit.id, tool: "submit_findings", input: { count: parsed.data.findings.length } });
          ctx.emit({ type: "tool.result", agent, callId: submit.id, summary: `${parsed.data.findings.length} findings submitted` });
          ctx.toolCalls++;
          return parsed.data.findings.map<Finding>((f) => ({ claim: f.claim, citation: { passageId: f.passage_id, quote: f.quote } }));
        }
      }

      const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
      for (const call of calls) {
        if (call.name === "search_corpus") {
          const input = ResearchInput.search_corpus.safeParse(call.input);
          if (!input.success) {
            results.push({ type: "tool_result", tool_use_id: call.id, is_error: true, content: "Invalid input" });
            continue;
          }
          const hits = ctx.search(agent, input.data.query);
          results.push({
            type: "tool_result",
            tool_use_id: call.id,
            content: hits.length
              ? hits.map((h) => `[${h.id}] ${h.docTitle} \u203a ${h.heading}\n${h.snippet}`).join("\n\n")
              : "No matching passages.",
          });
        } else if (call.name === "read_passage") {
          const input = ResearchInput.read_passage.safeParse(call.input);
          const p = input.success ? ctx.readPassage(agent, input.data.passage_id) : undefined;
          results.push(
            p
              ? { type: "tool_result", tool_use_id: call.id, content: `[${p.id}] ${p.docTitle} (${p.source}) \u203a ${p.heading}\n${p.text}` }
              : { type: "tool_result", tool_use_id: call.id, is_error: true, content: "Unknown passage id." },
          );
        } else {
          results.push({ type: "tool_result", tool_use_id: call.id, is_error: true, content: "Invalid submit_findings input; try again." });
        }
      }
      messages.push({ role: "user", content: results });
    }
    ctx.thought(agent, "Reached the turn limit without submitting findings.");
    return [];
  },

  async write(ctx, plan, findings) {
    const notes = plan
      .map((sq) => {
        const fs = findings.get(sq.id) ?? [];
        return `## ${sq.title}: ${sq.question}\n${fs.map((f) => `- ${f.claim} [${f.citation.passageId}] "${f.citation.quote}"`).join("\n") || "- (no findings)"}`;
      })
      .join("\n\n");
    const ids = [...findings.values()].flat().map((f) => f.citation.passageId);
    const out = await structured(
      ctx,
      "writer",
      ReportSchema,
      "You write the final research brief for a busy SaaS founder. Use only the researchers' notes and the source passages. " +
        "Write a 2-3 claim bottom line, then one section per research angle. Every claim needs at least one citation, and every citation quote " +
        "must be copied word for word from the passage it cites. Where sources disagree, say so plainly instead of picking a side. Be concise.",
      `Question: ${ctx.question}\n\nResearcher notes:\n${notes}\n\nSource passages:\n${passageBlock(ids)}`,
      "medium",
    );
    let n = 0;
    const toClaim = (c: z.infer<typeof ClaimSchema>) => ({
      id: `c${++n}`,
      text: c.text,
      citations: c.citations.map((x) => ({ passageId: x.passage_id, quote: x.quote })),
    });
    const report: Report = {
      title: out.title,
      summary: out.summary.map(toClaim),
      sections: out.sections.map((s) => ({ heading: s.heading, claims: s.claims.map(toClaim) })),
    };
    return report;
  },

  async critique(ctx, report, checks) {
    const claims = allClaims(report);
    const claimText = claims
      .map((c) => {
        const cs = checks.filter((k) => k.claimId === c.id).map((k) => `${k.passageId}: quote ${k.quoteStatus}`);
        return `[${c.id}] ${c.text}\n  cites: ${c.citations.map((x) => `${x.passageId} "${x.quote}"`).join("; ")}\n  verifier: ${cs.join(", ")}`;
      })
      .join("\n");
    const out = await structured(
      ctx,
      "critic",
      CritiqueSchema,
      "You are the critic on a research team. For every claim, judge whether its cited passages actually support it: supported, partial (true but overstated, or missing context) or unsupported. " +
        "A citation the verifier marked missing cannot support anything. Then list real contradictions between passages, where two sources make incompatible statements about the same thing. " +
        "Quote both sides word for word. Do not invent contradictions; an empty list is fine. Keep notes to one sentence.",
      `Question: ${ctx.question}\n\nClaims:\n${claimText}\n\nPassages the team read:\n${passageBlock(ctx.read.keys())}`,
      "medium",
    );
    return {
      judgments: out.judgments.map((j) => ({ claimId: j.claim_id, verdict: j.verdict, note: j.note })),
      contradictions: out.contradictions.slice(0, 5).map((x, i) => ({
        id: `x${i + 1}`,
        topic: x.topic,
        a: { passageId: x.a.passage_id, quote: x.a.quote },
        b: { passageId: x.b.passage_id, quote: x.b.quote },
        note: x.note,
      })),
    };
  },
};
