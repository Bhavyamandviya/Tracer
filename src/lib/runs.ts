import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { EngineKind, RunEvent, RunEventInput, RunSummary } from "./types";
import { claudeEngine } from "./engine/claude";
import { offlineEngine } from "./engine/offline";
import { runPipeline } from "./engine/orchestrator";
import { summarize } from "./reduce";
import { DATA_DIR, EPHEMERAL, EXAMPLE_RUN_DIR } from "./datadir";

// Event-sourced run store. A live run keeps its log in memory and fans events out
// to SSE subscribers; finished runs are written to <data dir>/runs/<id>.json and can be
// replayed later from the same log. Recorded examples in examples/runs are listed too.

const RUN_DIR = path.join(DATA_DIR, "runs");
const RUN_DIRS = [EXAMPLE_RUN_DIR, RUN_DIR];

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

export function startRun(question: string, engineKind: EngineKind): { id: string; createdAt: string } {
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
  return { id, createdAt: run.createdAt };
}

function persist(run: LiveRun) {
  try {
    fs.mkdirSync(RUN_DIR, { recursive: true });
    fs.writeFileSync(
      path.join(RUN_DIR, `${run.id}.json`),
      JSON.stringify({ id: run.id, createdAt: run.createdAt, events: run.events }, null, 1),
    );
  } catch (err) {
    // The run stays replayable from memory; failing to save it must not fail the run.
    console.error(`Could not save run ${run.id}:`, err);
  }
}

function readStored(id: string): { id: string; createdAt: string; events: RunEvent[] } | null {
  if (!/^[a-z0-9-]+$/i.test(id)) return null;
  for (const dir of RUN_DIRS) {
    const file = path.join(dir, `${id}.json`);
    if (fs.existsSync(/*turbopackIgnore: true*/ file)) return JSON.parse(fs.readFileSync(/*turbopackIgnore: true*/ file, "utf8"));
  }
  return null;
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
  // Without shared storage, a run listed here might not open on the instance that gets the
  // next request, so list only the recorded runs; each browser adds its own (run-client.ts).
  const dirs = EPHEMERAL ? [EXAMPLE_RUN_DIR] : RUN_DIRS;
  // examples/runs reaches the server bundle through outputFileTracingIncludes in next.config.ts.
  for (const dir of dirs) {
    if (!fs.existsSync(/*turbopackIgnore: true*/ dir)) continue;
    for (const f of fs.readdirSync(/*turbopackIgnore: true*/ dir).filter((f) => f.endsWith(".json"))) {
      try {
        const r = JSON.parse(fs.readFileSync(/*turbopackIgnore: true*/ path.join(dir, f), "utf8"));
        byId.set(r.id, summarize(r.id, r.createdAt, r.events));
      } catch {
        /* skip unreadable file */
      }
    }
  }
  if (!EPHEMERAL) for (const r of live.values()) byId.set(r.id, summarize(r.id, r.createdAt, r.events));
  return [...byId.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit);
}
