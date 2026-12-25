import type { EngineKind, RunEvent, RunEventInput, RunSummary } from "./types";
import { summarize } from "./reduce";

// Browser side of a run. The request that starts a run also streams it, so a run never
// depends on a second request reaching the same server instance. The stream is read here,
// outside React, so it survives the navigation from the home page to the run page.
// Finished logs are kept in localStorage, so this browser can reopen its own runs.

interface ClientRun {
  id: string;
  createdAt: string;
  question: string;
  engine?: EngineKind;
  events: RunEvent[];
  done: boolean;
}

interface LiveRun extends ClientRun {
  listeners: Set<() => void>;
  abort: AbortController;
}

const KEY = "tracer.run.";
const KEEP = 12;
/** The server sends at least a heartbeat every 15 s (sse.ts), so a longer silence means the stream is dead. */
const STALL_MS = 20_000;
const live = new Map<string, LiveRun>();

function readStored(id: string): ClientRun | null {
  try {
    return JSON.parse(localStorage.getItem(KEY + id) ?? "null");
  } catch {
    return null;
  }
}

function allStored(): ClientRun[] {
  try {
    return Object.keys(localStorage)
      .filter((k) => k.startsWith(KEY))
      .map((k) => readStored(k.slice(KEY.length)))
      .filter((r): r is ClientRun => !!r)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  } catch {
    return []; // storage blocked
  }
}

function store({ id, createdAt, question, engine, events, done }: ClientRun) {
  // An unfinished run is stored without events: enough to offer running it again after a reload.
  const value = JSON.stringify({ id, createdAt, question, engine, events: done ? events : [], done });
  const older = allStored().filter((r) => r.id !== id);
  try {
    for (const r of older.splice(KEEP - 1)) localStorage.removeItem(KEY + r.id);
  } catch {
    return;
  }
  for (;;) {
    try {
      localStorage.setItem(KEY + id, value);
      return;
    } catch {
      const oldest = older.pop(); // over quota: drop the oldest run and retry
      if (!oldest) return;
      localStorage.removeItem(KEY + oldest.id);
    }
  }
}

function push(run: LiveRun, event: RunEvent) {
  run.events = [...run.events, event];
  for (const l of run.listeners) l();
}

/** End a run from this side, when the server can no longer tell us how it ended. */
function endLocally(run: LiveRun, message: string) {
  if (!run.events.length) push(run, { type: "run.started", question: run.question, engine: run.engine ?? "offline", seq: 0, t: 0 });
  const t = Math.max(Date.now() - Date.parse(run.createdAt), run.events.at(-1)?.t ?? 0);
  const input: RunEventInput = { type: "run.error", message };
  push(run, { ...input, seq: run.events.length, t } as RunEvent);
}

async function* frames(body: ReadableStream<Uint8Array>, onData: () => void) {
  const reader = body.pipeThrough(new TextDecoderStream() as ReadableWritablePair<string, Uint8Array>).getReader();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    onData();
    buffer += value;
    let end: number;
    while ((end = buffer.indexOf("\n\n")) >= 0) {
      const lines = buffer.slice(0, end).split("\n");
      buffer = buffer.slice(end + 2);
      const field = (name: string) => lines.find((l) => l.startsWith(`${name}: `))?.slice(name.length + 2);
      const data = field("data");
      if (data) yield { event: field("event") ?? "message", data };
    }
  }
}

/** Start a run. Resolves with its id as soon as the server accepts it; events keep arriving after that. */
export async function startRun(question: string, engine?: EngineKind): Promise<string> {
  const abort = new AbortController();
  let stalled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const alive = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      stalled = true;
      abort.abort();
    }, STALL_MS);
  };

  let stream: ReturnType<typeof frames>;
  let started: { id: string; createdAt: string };
  alive();
  try {
    const res = await fetch("/api/runs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question, engine }),
      signal: abort.signal,
    });
    if (!res.ok || !res.body) {
      const data = await res.json().catch(() => null);
      throw new Error(data?.error ?? "Could not start the run.");
    }
    stream = frames(res.body, alive);
    const first = await stream.next();
    if (first.done || first.value.event !== "run") throw new Error("Could not start the run.");
    started = JSON.parse(first.value.data);
  } catch (err) {
    clearTimeout(timer);
    throw stalled ? new Error("The server didn't respond. Please try again.") : err;
  }
  const { id, createdAt } = started;
  const run: LiveRun = { id, createdAt, question, engine, events: [], done: false, listeners: new Set(), abort };
  live.set(id, run);
  store(run);

  void (async () => {
    try {
      for await (const f of stream) {
        if (f.event === "message") push(run, JSON.parse(f.data));
        if (f.event === "end") run.done = true;
      }
    } catch {
      /* handled below: the stream broke or was stopped */
    }
    clearTimeout(timer);
    if (run.done) store(run);
    else if (stalled) endLocally(run, "The server stopped responding before the run finished.");
    else endLocally(run, abort.signal.aborted ? "Run stopped." : "The connection was lost before the run finished.");
    for (const l of run.listeners) l();
  })();
  return id;
}

export interface RunSnapshot {
  events: RunEvent[];
  ended: boolean;
}

/** Follow a run this browser started or has stored. Returns null if it only exists on the server. */
export function followRun(id: string, onChange: (s: RunSnapshot) => void): (() => void) | null {
  const run = live.get(id);
  if (run) {
    const notify = () => {
      const last = run.events.at(-1)?.type;
      onChange({ events: run.events, ended: last === "run.finished" || last === "run.error" });
    };
    run.listeners.add(notify);
    notify();
    return () => run.listeners.delete(notify);
  }
  const stored = readStored(id);
  if (!stored?.done) return null;
  onChange({ events: stored.events, ended: true });
  return () => {};
}

/** The question of a run that was cut off by a reload, so it can be offered again. */
export function interruptedRun(id: string): { question: string; engine?: EngineKind } | null {
  const r = readStored(id);
  return r && !r.done ? { question: r.question, engine: r.engine } : null;
}

export async function stopRun(id: string) {
  const res = await fetch(`/api/runs/${id}/cancel`, { method: "POST" }).then((r) => r.json()).catch(() => null);
  // If another instance answered, closing our stream is what stops the run.
  if (!res?.cancelled) live.get(id)?.abort.abort();
}

export function localRuns(): RunSummary[] {
  const byId = new Map(allStored().filter((r) => r.done).map((r) => [r.id, r]));
  for (const r of live.values()) byId.set(r.id, r);
  return [...byId.values()].map((r) => summarize(r.id, r.createdAt, r.events)).map((s) => ({ ...s, question: s.question || "Starting…" }));
}
