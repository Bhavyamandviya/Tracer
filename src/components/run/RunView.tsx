"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { EngineKind, RunEvent } from "@/lib/types";
import { reduce } from "@/lib/reduce";
import { followRun, interruptedRun, startRun, stopRun } from "@/lib/run-client";
import { Card, Dot, NavBar, Pill, cx, fmtMs } from "../ui";
import { AgentGraph } from "./AgentGraph";
import { ReportView, type OpenSource } from "./ReportView";
import { SourceDrawer } from "./SourceDrawer";
import { Trace } from "./Trace";

export function RunView() {
  const { id } = useParams<{ id: string }>();
  // Keyed by run, so starting another run from this page begins with clean state.
  return <Run key={id} id={id} />;
}

function Run({ id }: { id: string }) {
  const router = useRouter();
  const [startError, setStartError] = useState<string | null>(null);
  const [events, setEvents] = useState<RunEvent[]>([]);
  const [missing, setMissing] = useState(false);
  const [streamDone, setStreamDone] = useState(false);
  const [cursor, setCursor] = useState<number | null>(null); // null = follow latest
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(2);
  const [selected, setSelected] = useState<string | null>(null);
  const [source, setSource] = useState<OpenSource | null>(null);
  const lastWall = useRef<{ wall: number; t: number }>({ wall: 0, t: 0 });
  const [clock, setClock] = useState(0);

  // A run this browser started streams through run-client. Any other run comes from the
  // server, which replays the log, then pushes new events.
  useEffect(() => {
    const unfollow = followRun(id, (s) => {
      lastWall.current = { wall: Date.now(), t: s.events.at(-1)?.t ?? 0 };
      setEvents(s.events);
      if (s.ended) setStreamDone(true);
    });
    if (unfollow) return unfollow;
    const es = new EventSource(`/api/runs/${id}/events`);
    const seen = new Set<number>();
    es.onmessage = (m) => {
      const e = JSON.parse(m.data) as RunEvent;
      if (seen.has(e.seq)) return;
      seen.add(e.seq);
      lastWall.current = { wall: Date.now(), t: e.t };
      setEvents((prev) => [...prev, e]);
    };
    es.addEventListener("end", () => {
      setStreamDone(true);
      es.close();
    });
    es.addEventListener("missing", () => {
      setMissing(true);
      es.close();
    });
    return () => es.close();
  }, [id]);

  const lastT = events.length ? events[events.length - 1].t : 0;
  const view = useMemo(() => reduce(cursor == null ? events : events.filter((e) => e.t <= cursor)), [events, cursor]);
  const live = view.status === "running" && cursor == null && !streamDone;

  // Tick a clock while the run is live so timers move between events.
  useEffect(() => {
    if (!live) return;
    const h = setInterval(() => setClock(lastWall.current.t + (Date.now() - lastWall.current.wall)), 250);
    return () => clearInterval(h);
  }, [live]);
  const nowT = live ? Math.max(clock, lastT) : (cursor ?? lastT);

  // Replay: advance the cursor in real time x speed.
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let prev = performance.now();
    const step = (now: number) => {
      const dt = (now - prev) * speed;
      prev = now;
      setCursor((c) => {
        const next = (c ?? 0) + dt;
        if (next >= lastT) {
          setPlaying(false);
          return null;
        }
        return next;
      });
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [playing, speed, lastT]);

  const openSource = useCallback((s: OpenSource) => setSource(s), []);
  const closeSource = useCallback(() => setSource(null), []);

  const ask = useCallback(
    async (question: string, engine?: EngineKind) => {
      setStartError(null);
      try {
        router.push(`/runs/${await startRun(question, engine)}`);
      } catch (err) {
        setStartError((err as Error).message);
      }
    },
    [router],
  );

  if (missing) {
    const cut = interruptedRun(id);
    return (
      <>
        <NavBar />
        <main className="mx-auto max-w-xl p-16 text-center">
          <h1 className="text-xl font-semibold">{cut ? "This run was interrupted" : "Run not found"}</h1>
          <p className="mt-2 text-muted">
            {cut ? `The page was closed or reloaded before it finished: “${cut.question}”` : "Runs can be reopened in the browser that started them."}
          </p>
          {cut && (
            <button onClick={() => ask(cut.question, cut.engine)} className="mt-6 block w-full rounded-lg bg-accent px-5 py-2 text-sm font-semibold text-black">
              Run it again
            </button>
          )}
          {startError && <p className="mt-3 text-sm text-bad">{startError}</p>}
          <Link href="/" className="mt-6 inline-block text-accent hover:underline">
            ← Ask a new question
          </Link>
        </main>
      </>
    );
  }

  const stats = view.stats;
  const agentsDone = Object.values(view.agents).filter((a) => a.status !== "running").length;
  const toolCalls = Object.values(view.agents).reduce((n, a) => n + a.steps.filter((s) => s.kind === "tool").length, 0);
  const statusColor = view.status === "error" ? "var(--color-bad)" : view.status === "done" ? "var(--color-ok)" : "var(--color-accent)";

  return (
    <div className="flex h-screen flex-col">
      <NavBar
        right={
          <>
            {live && (
              <button onClick={() => stopRun(id)} className="text-xs text-muted hover:text-bad">
                Stop run
              </button>
            )}
            <Link href="/" className="rounded-lg border border-line px-3 py-1.5 text-sm text-muted transition hover:border-accent/50 hover:text-ink">
              New question
            </Link>
          </>
        }
      />

      <div className="border-b border-line">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center gap-x-6 gap-y-2 px-5 py-3">
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-lg font-semibold tracking-tight" title={view.question}>
              {view.question || <span className="text-faint">Connecting…</span>}
            </h1>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <Pill color={statusColor}>
                <Dot color={statusColor} pulse={live} />
                {view.status === "running" ? (cursor != null ? "replaying" : "running") : view.status === "done" ? "complete" : view.status}
              </Pill>
              <Pill>{view.engine === "claude" ? `Claude · ${view.model}` : "Heuristic engine · no LLM"}</Pill>
              {view.error && <span className="text-xs text-bad">{view.error}</span>}
            </div>
          </div>
          <dl className="flex gap-6 font-mono text-sm">
            <Metric label="elapsed" value={fmtMs(stats?.durationMs ?? Math.round(nowT))} />
            <Metric label="agents" value={`${agentsDone}/${Math.max(view.order.length, 1)}`} />
            <Metric label="tool calls" value={String(stats?.toolCalls ?? toolCalls)} />
            {stats && view.engine === "claude" && (
              <>
                <Metric label="tokens" value={`${((stats.usage.inputTokens + stats.usage.outputTokens) / 1000).toFixed(1)}k`} />
                <Metric label="cost" value={`$${stats.usage.costUsd.toFixed(3)}`} />
              </>
            )}
            {stats && <Metric label="passages read" value={String(stats.passagesRead)} />}
          </dl>
        </div>
      </div>

      <main className="mx-auto grid min-h-0 w-full max-w-[1440px] flex-1 gap-4 p-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.08fr)]">
        <div className="flex min-h-0 flex-col gap-4">
          <Card title="Agent graph" right={<span className="text-xs text-faint">click a node to filter the trace</span>}>
            <div className="px-3 py-3">
              <AgentGraph state={{ ...view, t: nowT }} selected={selected} onSelect={setSelected} />
            </div>
          </Card>
          <Card
            className="flex min-h-[260px] flex-1 flex-col"
            title="Trace"
            right={<span className="font-mono text-xs text-faint">{events.length} events</span>}
          >
            <Trace state={view} filter={selected} onClearFilter={() => setSelected(null)} onOpenPassage={(pid) => openSource({ passageId: pid })} follow={cursor == null || playing} />
          </Card>
        </div>
        <Card className="flex min-h-[420px] flex-col">
          <ReportView state={view} onOpen={openSource} onAsk={(q) => ask(q, view.engine)} />
          {startError && <p className="px-6 pb-4 text-sm text-bad">{startError}</p>}
        </Card>
      </main>

      <footer className="border-t border-line bg-panel/80">
        <div className="mx-auto flex max-w-[1440px] items-center gap-4 px-5 py-2.5">
          <button
            disabled={!streamDone}
            onClick={() => {
              if (playing) return setPlaying(false);
              if (cursor == null) setCursor(0);
              setPlaying(true);
            }}
            className="w-24 rounded-md border border-line px-3 py-1 text-xs font-medium text-ink transition hover:border-accent/50 disabled:opacity-40"
          >
            {playing ? "❚❚ Pause" : "▶ Replay"}
          </button>
          <input
            type="range"
            min={0}
            max={Math.max(lastT, 1)}
            value={cursor ?? lastT}
            disabled={!streamDone}
            onChange={(e) => {
              setPlaying(false);
              const v = Number(e.target.value);
              setCursor(v >= lastT ? null : v);
            }}
            className="flex-1 accent-[var(--color-accent)] disabled:opacity-40"
            aria-label="Replay position"
          />
          <span className="w-24 text-right font-mono text-xs text-muted">
            {((cursor ?? lastT) / 1000).toFixed(1)}s / {(lastT / 1000).toFixed(1)}s
          </span>
          <div className="flex rounded-md border border-line p-0.5 text-xs">
            {[1, 2, 4].map((s) => (
              <button key={s} onClick={() => setSpeed(s)} className={cx("rounded px-2 py-0.5", speed === s ? "bg-panel-2 text-ink" : "text-muted")}>
                {s}×
              </button>
            ))}
          </div>
          {cursor != null && (
            <button
              onClick={() => {
                setPlaying(false);
                setCursor(null);
              }}
              className="text-xs text-accent hover:underline"
            >
              Jump to end
            </button>
          )}
        </div>
      </footer>

      <SourceDrawer open={source} state={view} onClose={closeSource} />
    </div>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="text-right">
      <dt className="font-sans text-[11px] tracking-wide text-faint uppercase">{label}</dt>
      <dd className="text-ink">{value}</dd>
    </div>
  );
}
