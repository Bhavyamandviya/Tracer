"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { EngineKind, RunSummary } from "@/lib/types";
import { Card, Dot, NavBar, Pill, ROLE_COLOR, cx, fmtMs, timeAgo } from "../ui";
import { CorpusPanel } from "./CorpusPanel";

const SUGGESTIONS = [
  "Should an early-stage B2B SaaS move from seat-based to usage-based pricing?",
  "Free trial or freemium: which converts better for a developer tool?",
  "What actually reduces churn in the first 90 days?",
  "How should we price AI features without destroying gross margin?",
];

const STEPS = [
  { role: "planner" as const, name: "Planner", text: "Splits the question into 3-4 research angles." },
  { role: "researcher" as const, name: "Researchers", text: "Work in parallel: search, read, and quote passages." },
  { role: "writer" as const, name: "Writer", text: "Drafts a brief where every claim carries a citation." },
  { role: "verifier" as const, name: "Citation check", text: "Plain code finds every quote in its source text." },
  { role: "critic" as const, name: "Critic", text: "Grades each claim and surfaces contradictions." },
];

interface EngineInfo {
  default: EngineKind;
  claudeAvailable: boolean;
  model: string;
}

export function Home() {
  const router = useRouter();
  const [question, setQuestion] = useState("");
  const [runs, setRuns] = useState<RunSummary[] | null>(null);
  const [engine, setEngine] = useState<EngineInfo | null>(null);
  const [choice, setChoice] = useState<EngineKind | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/runs")
      .then((r) => r.json())
      .then((d) => {
        setRuns(d.runs);
        setEngine(d.engine);
        setChoice(d.engine.default);
      })
      .catch(() => setRuns([]));
  }, []);

  async function run(q = question) {
    if (q.trim().length < 8 || busy) return;
    setBusy(true);
    setError(null);
    const res = await fetch("/api/runs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question: q.trim(), engine: choice ?? undefined }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error ?? "Could not start the run.");
      setBusy(false);
      return;
    }
    router.push(`/runs/${data.id}`);
  }

  return (
    <>
      <NavBar
        right={
          engine && (
            <Pill color={engine.claudeAvailable ? "var(--color-accent)" : undefined}>
              <Dot color={engine.claudeAvailable ? "var(--color-accent)" : "var(--color-faint)"} />
              {engine.claudeAvailable ? `Claude ready · ${engine.model}` : "Offline demo engine"}
            </Pill>
          )
        }
      />
      <main className="grid-bg flex-1">
        <div className="mx-auto max-w-[1180px] px-5 pt-16 pb-20">
          <div className="max-w-3xl">
            <p className="mb-4 text-sm font-medium tracking-wide text-accent">MULTI-AGENT RESEARCH, WITH RECEIPTS</p>
            <h1 className="text-5xl font-semibold tracking-tight text-balance md:text-6xl">
              Answers you can <span className="text-accent">audit</span>.
            </h1>
            <p className="mt-5 max-w-2xl text-lg leading-relaxed text-muted">
              Ask a hard question. A planner splits it up, researchers work through your documents in parallel, a writer
              drafts a brief, and every citation is checked against its source before you read it. You watch all of it happen.
            </p>
          </div>

          <div className="mt-10 rounded-2xl border border-line-strong bg-panel/90 p-2 shadow-[0_0_80px_-30px_rgba(87,235,215,0.35)]">
            <textarea
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  run();
                }
              }}
              rows={2}
              placeholder="Ask something the corpus can answer, e.g. how should we price AI features?"
              className="w-full resize-none bg-transparent px-4 pt-3 text-lg outline-none placeholder:text-faint"
            />
            <div className="flex flex-wrap items-center gap-3 px-3 pb-2">
              {engine && (
                <div className="flex rounded-lg border border-line p-0.5 text-xs">
                  {(["offline", "claude"] as const).map((k) => (
                    <button
                      key={k}
                      disabled={k === "claude" && !engine.claudeAvailable}
                      onClick={() => setChoice(k)}
                      title={k === "claude" && !engine.claudeAvailable ? "Set ANTHROPIC_API_KEY to enable" : undefined}
                      className={cx(
                        "rounded-md px-3 py-1.5 transition",
                        choice === k ? "bg-panel-2 text-ink" : "text-muted hover:text-ink",
                        k === "claude" && !engine.claudeAvailable && "cursor-not-allowed opacity-40",
                      )}
                    >
                      {k === "offline" ? "Offline engine" : "Claude agents"}
                    </button>
                  ))}
                </div>
              )}
              <span className="text-xs text-faint">
                {choice === "claude"
                  ? "Claude plans, researches with tools, writes and critiques."
                  : "No API key needed: heuristic agents run the same pipeline."}
              </span>
              <button
                onClick={() => run()}
                disabled={busy || question.trim().length < 8}
                className="ml-auto rounded-lg bg-accent px-5 py-2 text-sm font-semibold text-black transition hover:brightness-110 disabled:opacity-40"
              >
                {busy ? "Starting…" : "Run research"}
              </button>
            </div>
          </div>
          {error && <p className="mt-3 text-sm text-bad">{error}</p>}

          <div className="mt-4 flex flex-wrap gap-2">
            {SUGGESTIONS.map((s) => (
              <button
                key={s}
                onClick={() => {
                  setQuestion(s);
                  run(s);
                }}
                className="rounded-full border border-line px-3.5 py-1.5 text-left text-sm text-muted transition hover:border-accent/50 hover:text-ink"
              >
                {s}
              </button>
            ))}
          </div>

          <ol className="mt-14 grid gap-3 md:grid-cols-5">
            {STEPS.map((s, i) => (
              <li key={s.name} className="rounded-xl border border-line bg-panel/60 p-4">
                <div className="flex items-center gap-2 text-sm font-medium">
                  <span className="font-mono text-xs text-faint">0{i + 1}</span>
                  <Dot color={ROLE_COLOR[s.role]} />
                  {s.name}
                </div>
                <p className="mt-2 text-sm leading-relaxed text-muted">{s.text}</p>
              </li>
            ))}
          </ol>

          <div className="mt-10 grid gap-6 lg:grid-cols-[1.25fr_1fr]">
            <Card title="Recent runs" right={runs && <span className="text-xs text-faint">{runs.length} shown</span>}>
              {runs === null ? (
                <div className="space-y-2 p-4">
                  {[0, 1, 2].map((i) => (
                    <div key={i} className="shimmer h-12 rounded-lg" />
                  ))}
                </div>
              ) : runs.length === 0 ? (
                <p className="p-6 text-sm text-muted">No runs yet. Pick a suggested question above to start one.</p>
              ) : (
                <ul className="divide-y divide-line">
                  {runs.map((r) => (
                    <li key={r.id}>
                      <Link href={`/runs/${r.id}`} className="flex items-center gap-4 px-4 py-3 transition hover:bg-panel-2">
                        <Dot
                          color={r.status === "error" ? "var(--color-bad)" : r.status === "running" ? "var(--color-accent)" : "var(--color-ok)"}
                          pulse={r.status === "running"}
                        />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm">{r.question}</p>
                          <p className="mt-0.5 text-xs text-faint">
                            {timeAgo(r.createdAt)} · {r.engine === "claude" ? "Claude" : "Offline"} · {fmtMs(r.durationMs)}
                          </p>
                        </div>
                        {r.claims != null && (
                          <span className="shrink-0 font-mono text-xs text-muted">
                            {r.supported ?? 0}/{r.claims} supported
                            {r.contradictions ? (
                              <span className="text-bad">
                                {" "}
                                · {r.contradictions} {r.contradictions === 1 ? "conflict" : "conflicts"}
                              </span>
                            ) : null}
                          </span>
                        )}
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
            <CorpusPanel />
          </div>
        </div>
      </main>
    </>
  );
}
