import type {
  AgentRole,
  CitationCheck,
  ClaimJudgment,
  Contradiction,
  EngineKind,
  Finding,
  Passage,
  PassageHit,
  Report,
  RunEvent,
  RunStats,
  RunSummary,
  SubQuestion,
} from "./types";

// Pure reducer: RunEvent[] -> RunState. The live view, the replay scrubber and
// the run list all go through this one function.

export type Step =
  | { kind: "thought"; text: string; t: number }
  | {
      kind: "tool";
      callId: string;
      tool: string;
      input: Record<string, unknown>;
      t: number;
      result?: { summary: string; hits?: PassageHit[]; isError?: boolean; t: number };
    };

export interface AgentState {
  id: string;
  role: AgentRole;
  label: string;
  detail?: string;
  status: "running" | "done" | "failed";
  startedAt: number;
  finishedAt?: number;
  summary?: string;
  steps: Step[];
}

export interface RunState {
  question: string;
  engine: EngineKind;
  model?: string;
  status: "idle" | "running" | "done" | "error";
  error?: string;
  agents: Record<string, AgentState>;
  order: string[];
  plan: SubQuestion[];
  findings: Record<string, Finding[]>;
  report?: Report;
  passages: Record<string, Passage>;
  checks: CitationCheck[];
  judgments: Record<string, ClaimJudgment>;
  contradictions: Contradiction[];
  stats?: RunStats;
  t: number;
}

export const emptyState = (): RunState => ({
  question: "",
  engine: "offline",
  status: "idle",
  agents: {},
  order: [],
  plan: [],
  findings: {},
  passages: {},
  checks: [],
  judgments: {},
  contradictions: [],
  t: 0,
});

export function reduce(events: RunEvent[]): RunState {
  const s = emptyState();
  for (const e of events) apply(s, e);
  return s;
}

function apply(s: RunState, e: RunEvent) {
  s.t = e.t;
  switch (e.type) {
    case "run.started":
      s.question = e.question;
      s.engine = e.engine;
      s.model = e.model;
      s.status = "running";
      break;
    case "agent.started":
      s.agents[e.agent] = {
        id: e.agent,
        role: e.role,
        label: e.label,
        detail: e.detail,
        status: "running",
        startedAt: e.t,
        steps: [],
      };
      s.order.push(e.agent);
      break;
    case "agent.thought":
      s.agents[e.agent]?.steps.push({ kind: "thought", text: e.text, t: e.t });
      break;
    case "tool.call":
      s.agents[e.agent]?.steps.push({ kind: "tool", callId: e.callId, tool: e.tool, input: e.input, t: e.t });
      break;
    case "tool.result": {
      const step = s.agents[e.agent]?.steps.find((x) => x.kind === "tool" && x.callId === e.callId);
      if (step && step.kind === "tool") step.result = { summary: e.summary, hits: e.hits, isError: e.isError, t: e.t };
      break;
    }
    case "agent.finished": {
      const a = s.agents[e.agent];
      if (a) {
        a.status = e.summary.startsWith("failed") ? "failed" : "done";
        a.finishedAt = e.t;
        a.summary = e.summary;
      }
      break;
    }
    case "plan":
      s.plan = e.subquestions;
      break;
    case "findings":
      s.findings[e.agent] = e.findings;
      break;
    case "report":
      s.report = e.report;
      break;
    case "sources":
      for (const p of e.passages) s.passages[p.id] = p;
      break;
    case "citations.checked":
      s.checks = e.checks;
      break;
    case "critique":
      s.judgments = Object.fromEntries(e.judgments.map((j) => [j.claimId, j]));
      s.contradictions = e.contradictions;
      break;
    case "run.finished":
      s.status = "done";
      s.stats = e.stats;
      break;
    case "run.error":
      s.status = "error";
      s.error = e.message;
      for (const a of Object.values(s.agents)) if (a.status === "running") a.status = "failed";
      break;
  }
}

export function summarize(id: string, createdAt: string, events: RunEvent[]): RunSummary {
  const s = reduce(events);
  const judgments = Object.values(s.judgments);
  return {
    id,
    question: s.question,
    engine: s.engine,
    createdAt,
    status: s.status === "idle" ? "running" : s.status,
    claims: s.status === "done" ? judgments.length : undefined,
    supported: judgments.filter((j) => j.verdict === "supported").length || undefined,
    contradictions: s.contradictions.length || undefined,
    durationMs: s.stats?.durationMs,
  };
}
