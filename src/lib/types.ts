// Shared types for the Tracer event protocol.
// A run is an append-only log of RunEvents. Server and client both derive state
// from the log, which is what makes live view, replay and time-travel the same code path.

export type EngineKind = "offline" | "claude";

export type AgentRole = "planner" | "researcher" | "writer" | "verifier" | "critic";

export interface Passage {
  id: string; // `${docId}#${n}`
  docId: string;
  docTitle: string;
  source: string;
  heading: string;
  text: string;
}

export interface PassageHit {
  id: string;
  docTitle: string;
  heading: string;
  score: number;
  snippet: string;
}

export interface SubQuestion {
  id: string; // matches researcher agent id, e.g. "researcher-1"
  title: string;
  question: string;
  queries: string[];
}

export interface Citation {
  passageId: string;
  quote: string;
}

export interface Finding {
  claim: string;
  citation: Citation;
}

export interface Claim {
  id: string; // "c1"
  text: string;
  citations: Citation[];
}

export interface ReportSection {
  heading: string;
  claims: Claim[];
}

export interface Report {
  title: string;
  summary: Claim[];
  sections: ReportSection[];
}

export type QuoteStatus = "exact" | "fuzzy" | "missing";
export type Verdict = "supported" | "partial" | "unsupported";

export interface CitationCheck {
  claimId: string;
  passageId: string;
  quoteStatus: QuoteStatus;
  matchScore: number; // 0..1
  span?: [number, number]; // char offsets in passage text
}

export interface ClaimJudgment {
  claimId: string;
  verdict: Verdict;
  note: string;
}

export interface Contradiction {
  id: string;
  topic: string;
  a: Citation;
  b: Citation;
  note: string;
}

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

export interface RunStats {
  durationMs: number;
  llmCalls: number;
  toolCalls: number;
  passagesRead: number;
  usage: Usage;
}

type E<T extends string, P> = { type: T; seq: number; t: number } & P;

export type RunEvent =
  | E<"run.started", { question: string; engine: EngineKind; model?: string }>
  | E<"agent.started", { agent: string; role: AgentRole; label: string; detail?: string }>
  | E<"agent.thought", { agent: string; text: string }>
  | E<"tool.call", { agent: string; callId: string; tool: string; input: Record<string, unknown> }>
  | E<"tool.result", { agent: string; callId: string; summary: string; hits?: PassageHit[]; isError?: boolean }>
  | E<"agent.finished", { agent: string; summary: string; usage?: Usage }>
  | E<"plan", { subquestions: SubQuestion[] }>
  | E<"findings", { agent: string; findings: Finding[] }>
  | E<"report", { report: Report }>
  | E<"sources", { passages: Passage[] }>
  | E<"citations.checked", { checks: CitationCheck[] }>
  | E<"critique", { judgments: ClaimJudgment[]; contradictions: Contradiction[] }>
  | E<"run.finished", { stats: RunStats }>
  | E<"run.error", { message: string }>;

export type RunEventType = RunEvent["type"];

// Distributive Omit so each union member keeps its own payload.
export type RunEventInput = RunEvent extends infer T
  ? T extends RunEvent
    ? Omit<T, "seq" | "t">
    : never
  : never;

export interface RunSummary {
  id: string;
  question: string;
  engine: EngineKind;
  createdAt: string;
  status: "running" | "done" | "error";
  claims?: number;
  supported?: number;
  contradictions?: number;
  durationMs?: number;
}

export type Emit = (event: RunEventInput) => void;
