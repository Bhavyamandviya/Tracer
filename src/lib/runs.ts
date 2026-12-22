import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { EngineKind, RunEvent, RunEventInput, RunSummary } from "./types";
import { claudeEngine } from "./engine/claude";
import { offlineEngine } from "./engine/offline";
import { runPipeline } from "./engine/orchestrator";
import { summarize } from "./reduce";

// Event-sourced run store. A live run keeps its log in memory and fans events out
// to SSE subscribers; finished runs are written to .data/runs/<id>.json and can be
// replayed later from the same log.

const RUN_DIR = path.join(process.cwd(), ".data", "runs");

interface LiveRun {
  id: string;
  createdAt: string;
  events: RunEvent[];
  listeners: Set<(e: RunEvent) => void>;
  done: boolean;
  abort: AbortController;
}

const g = globalThis as unknown as { __tracerRuns?: Map<string, LiveRun> };
const live = (g.__tracerRuns ??= new Map());

export function claudeAvailable(): boolean {
  // TRACER_ENGINE=claude covers credentials the SDK finds on its own (e.g. an `ant auth login` profile).
  return !!(
    process.env.ANTHROPIC_API_KEY ||
    process.env.ANTHROPIC_AUTH_TOKEN ||
    process.env.ANTHROPIC_PROFILE ||
    process.env.TRACER_ENGINE === "claude"
  );
}

export function defaultEngine(): EngineKind {
  const forced = process.env.TRACER_ENGINE;
  if (forced === "offline" || forced === "claude") return forced;
  return claudeAvailable() ? "claude" : "offline";
}

export function startRun(question: string, engineKind: EngineKind): string {
  const id = randomUUID().slice(0, 8);
  const run: LiveRun = {
    id,
    createdAt: new Date().toISOString(),
    events: [],
    listeners: new Set(),
    done: false,
    abort: new AbortController(),
  };
  live.set(id, run);
  const t0 = Date.now();

  const emit = (input: RunEventInput) => {
    const event = { ...input, seq: run.events.length, t: Date.now() - t0 } as RunEvent;
    run.events.push(event);
    for (const l of run.listeners) l(event);
    if (event.type === "run.finished" || event.type === "run.error") {
      run.done = true;
      persist(run);
    }
  };

  const engine = engineKind === "claude" ? claudeEngine : offlineEngine;
  void runPipeline(engine, question, emit, run.abort.signal);
  return id;
}

function persist(run: LiveRun) {
  fs.mkdirSync(RUN_DIR, { recursive: true });
  fs.writeFileSync(
    path.join(RUN_DIR, `${run.id}.json`),
    JSON.stringify({ id: run.id, createdAt: run.createdAt, events: run.events }, null, 1),
  );
}

function readStored(id: string): { id: string; createdAt: string; events: RunEvent[] } | null {
  if (!/^[a-z0-9-]+$/i.test(id)) return null;
  const file = path.join(RUN_DIR, `${id}.json`);
  if (!fs.existsSync(file)) return null;
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

/** Subscribe to a run: replays the log so far, then streams new events. Returns unsubscribe, or null if unknown. */
export function subscribe(id: string, onEvent: (e: RunEvent) => void, onEnd: () => void): (() => void) | null {
  const run = live.get(id);
  if (run) {
    for (const e of run.events) onEvent(e);
    if (run.done) {
      onEnd();
      return () => {};
    }
    const l = (e: RunEvent) => {
      onEvent(e);
      if (e.type === "run.finished" || e.type === "run.error") onEnd();
    };
    run.listeners.add(l);
    return () => run.listeners.delete(l);
  }
  const stored = readStored(id);
  if (!stored) return null;
  for (const e of stored.events) onEvent(e);
  onEnd();
  return () => {};
}

export function cancelRun(id: string): boolean {
  const run = live.get(id);
  if (!run || run.done) return false;
  run.abort.abort();
  return true;
}

export function listRuns(limit = 12): RunSummary[] {
  const byId = new Map<string, RunSummary>();
  if (fs.existsSync(RUN_DIR)) {
    for (const f of fs.readdirSync(RUN_DIR).filter((f) => f.endsWith(".json"))) {
      try {
        const r = JSON.parse(fs.readFileSync(path.join(RUN_DIR, f), "utf8"));
        byId.set(r.id, summarize(r.id, r.createdAt, r.events));
      } catch {
        /* skip unreadable file */
      }
    }
  }
  for (const r of live.values()) byId.set(r.id, summarize(r.id, r.createdAt, r.events));
  return [...byId.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit);
}
