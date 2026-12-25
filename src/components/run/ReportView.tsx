"use client";

import { useMemo, useState } from "react";
import type { Citation, Claim, CitationCheck } from "@/lib/types";
import type { RunState } from "@/lib/reduce";
import { SUGGESTIONS } from "@/lib/suggestions";
import { Pill, ROLE_COLOR, VERDICT_COLOR, cx } from "../ui";

export interface OpenSource {
  passageId: string;
  quote?: string;
  claimId?: string;
}

type Tab = "report" | "conflicts" | "evidence";

export function ReportView({
  state,
  onOpen,
  onAsk,
}: {
  state: RunState;
  onOpen: (s: OpenSource) => void;
  onAsk: (question: string) => void;
}) {
  const [tab, setTab] = useState<Tab>("report");
  const report = state.report;

  // Footnote numbers: one per distinct passage, in reading order.
  const footnotes = useMemo(() => {
    const m = new Map<string, number>();
    if (!report) return m;
    for (const c of [...report.summary, ...report.sections.flatMap((s) => s.claims)])
      for (const cit of c.citations) if (!m.has(cit.passageId)) m.set(cit.passageId, m.size + 1);
    return m;
  }, [report]);

  const checksByClaim = useMemo(() => {
    const m = new Map<string, CitationCheck[]>();
    for (const c of state.checks) m.set(c.claimId, [...(m.get(c.claimId) ?? []), c]);
    return m;
  }, [state.checks]);

  const empty = !!report && report.summary.length + report.sections.reduce((n, s) => n + s.claims.length, 0) === 0;
  const judgments = Object.values(state.judgments);
  const count = (v: string) => judgments.filter((j) => j.verdict === v).length;
  const exact = state.checks.filter((c) => c.quoteStatus === "exact").length;
  const findingsCount = Object.values(state.findings).reduce((n, f) => n + f.length, 0);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-1 border-b border-line px-3">
        {(
          [
            ["report", "Report"],
            ["conflicts", `Contradictions${state.contradictions.length ? ` (${state.contradictions.length})` : ""}`],
            ["evidence", `Evidence${findingsCount ? ` (${findingsCount})` : ""}`],
          ] as [Tab, string][]
        ).map(([k, label]) => (
          <button
            key={k}
            onClick={() => setTab(k)}
            className={cx(
              "-mb-px border-b-2 px-3 py-2.5 text-sm transition",
              tab === k ? "border-accent text-ink" : "border-transparent text-muted hover:text-ink",
              k === "conflicts" && state.contradictions.length > 0 && tab !== k && "text-bad/90",
            )}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {tab === "report" &&
          (report && empty ? (
            <NotCovered state={state} onAsk={onAsk} />
          ) : report ? (
            <article className="mx-auto max-w-[760px] px-6 py-6">
              <div className="flex flex-wrap gap-2">
                <Pill>{judgments.length || report.summary.length + report.sections.reduce((n, s) => n + s.claims.length, 0)} claims</Pill>
                {state.checks.length > 0 && (
                  <Pill color="var(--color-verifier)">
                    {exact}/{state.checks.length} quotes verbatim
                  </Pill>
                )}
                {judgments.length > 0 && (
                  <>
                    <Pill color={VERDICT_COLOR.supported}>{count("supported")} supported</Pill>
                    {count("partial") > 0 && <Pill color={VERDICT_COLOR.partial}>{count("partial")} partial</Pill>}
                    {count("unsupported") > 0 && <Pill color={VERDICT_COLOR.unsupported}>{count("unsupported")} unsupported</Pill>}
                  </>
                )}
                {state.contradictions.length > 0 && (
                  <button onClick={() => setTab("conflicts")}>
                    <Pill color="var(--color-bad)">
                      {state.contradictions.length} {state.contradictions.length === 1 ? "contradiction" : "contradictions"} →
                    </Pill>
                  </button>
                )}
                {judgments.length === 0 && state.status === "running" && <Pill>critic reviewing…</Pill>}
              </div>

              <h1 className="mt-5 text-2xl font-semibold tracking-tight text-balance">{report.title}</h1>

              {report.summary.length > 0 && (
                <div className="mt-5 rounded-xl border border-accent/25 bg-accent/[0.04] p-4">
                  <p className="mb-2 text-xs font-semibold tracking-wide text-accent uppercase">Bottom line</p>
                  <div className="space-y-2.5">
                    {report.summary.map((c) => (
                      <ClaimLine key={c.id} claim={c} state={state} checks={checksByClaim.get(c.id)} footnotes={footnotes} onOpen={onOpen} />
                    ))}
                  </div>
                </div>
              )}

              {report.sections.map((s) => (
                <section key={s.heading} className="mt-7">
                  <h2 className="text-lg font-semibold">{s.heading}</h2>
                  <div className="mt-3 space-y-3">
                    {s.claims.map((c) => (
                      <ClaimLine key={c.id} claim={c} state={state} checks={checksByClaim.get(c.id)} footnotes={footnotes} onOpen={onOpen} />
                    ))}
                  </div>
                </section>
              ))}

              <section className="mt-9 border-t border-line pt-4">
                <h2 className="text-xs font-semibold tracking-wide text-muted uppercase">Sources</h2>
                <ol className="mt-2 space-y-1">
                  {[...footnotes.entries()].map(([pid, n]) => {
                    const p = state.passages[pid];
                    return (
                      <li key={pid}>
                        <button onClick={() => onOpen({ passageId: pid })} className="text-left text-sm text-muted hover:text-ink">
                          <span className="mr-2 font-mono text-xs text-faint">[{n}]</span>
                          {p ? (
                            <>
                              {p.docTitle} <span className="text-faint">· {p.source} · §{p.heading || "intro"}</span>
                            </>
                          ) : (
                            pid
                          )}
                        </button>
                      </li>
                    );
                  })}
                </ol>
              </section>
            </article>
          ) : (
            <Waiting state={state} findings={findingsCount} onAsk={onAsk} />
          ))}

        {tab === "conflicts" && (
          <div className="space-y-4 p-6">
            {state.contradictions.length === 0 ? (
              <p className="text-sm text-muted">
                {state.status === "running" ? "The critic has not reported yet." : "The critic found no contradictions between the sources the team read."}
              </p>
            ) : (
              state.contradictions.map((x) => (
                <div key={x.id} className="rounded-xl border border-bad/25 bg-bad/[0.03] p-4">
                  <p className="text-xs font-semibold tracking-wide text-bad uppercase">{x.topic}</p>
                  <div className="mt-3 grid gap-3 md:grid-cols-2">
                    {[x.a, x.b].map((side, i) => (
                      <QuoteCard key={i} side={side} label={i === 0 ? "A" : "B"} state={state} onOpen={onOpen} />
                    ))}
                  </div>
                  <p className="mt-3 text-sm text-muted">{x.note}</p>
                </div>
              ))
            )}
          </div>
        )}

        {tab === "evidence" && (
          <div className="space-y-6 p-6">
            {state.plan.length === 0 && <p className="text-sm text-muted">Waiting for the planner.</p>}
            {state.plan.map((sq) => {
              const fs = state.findings[sq.id];
              return (
                <section key={sq.id}>
                  <h3 className="flex items-center gap-2 text-sm font-semibold">
                    <span className="h-2 w-2 rounded-full" style={{ background: ROLE_COLOR.researcher }} />
                    {sq.title}
                    <span className="font-normal text-faint">· {sq.question}</span>
                  </h3>
                  {!fs ? (
                    <div className="shimmer mt-2 h-14 rounded-lg" />
                  ) : fs.length === 0 ? (
                    <p className="mt-2 text-sm text-faint">No findings.</p>
                  ) : (
                    <ul className="mt-2 space-y-2">
                      {fs.map((f, i) => (
                        <li key={i}>
                          <QuoteCard side={f.citation} label={`${i + 1}`} state={state} onOpen={onOpen} claim={f.claim} />
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

function ClaimLine({
  claim,
  state,
  checks,
  footnotes,
  onOpen,
}: {
  claim: Claim;
  state: RunState;
  checks?: CitationCheck[];
  footnotes: Map<string, number>;
  onOpen: (s: OpenSource) => void;
}) {
  const j = state.judgments[claim.id];
  const color = j ? VERDICT_COLOR[j.verdict] : "rgb(255 255 255 / .12)";
  return (
    <div className="group relative pl-4" title={j ? `${j.verdict}: ${j.note}` : undefined}>
      <span className="absolute top-1 bottom-1 left-0 w-[3px] rounded-full" style={{ background: color }} />
      <p className="leading-relaxed text-ink/90">
        {claim.text}{" "}
        {claim.citations.map((cit, i) => {
          const check = checks?.find((c) => c.passageId === cit.passageId);
          const st = check?.quoteStatus;
          const chipColor = st === "exact" ? "var(--color-verifier)" : st === "fuzzy" ? "var(--color-warn)" : st === "missing" ? "var(--color-bad)" : "var(--color-faint)";
          return (
            <button
              key={i}
              onClick={() => onOpen({ passageId: cit.passageId, quote: cit.quote, claimId: claim.id })}
              className="mx-0.5 inline-flex -translate-y-0.5 items-center rounded px-1.5 py-px font-mono text-[11px] font-medium transition hover:brightness-125"
              style={{ color: chipColor, background: `color-mix(in srgb, ${chipColor} 14%, transparent)` }}
              title={st ? `Quote ${st === "exact" ? "found word for word" : st === "fuzzy" ? "found approximately" : "not found"} in source` : "Checking…"}
            >
              {footnotes.get(cit.passageId)}
              {st === "missing" && " ✕"}
            </button>
          );
        })}
      </p>
      {j && j.verdict !== "supported" && (
        <p className="mt-1 text-xs" style={{ color }}>
          {j.verdict === "partial" ? "Partly supported" : "Unsupported"}: {j.note}
        </p>
      )}
    </div>
  );
}

function QuoteCard({
  side,
  label,
  state,
  onOpen,
  claim,
}: {
  side: Citation;
  label: string;
  state: RunState;
  onOpen: (s: OpenSource) => void;
  claim?: string;
}) {
  const p = state.passages[side.passageId];
  return (
    <button
      onClick={() => onOpen({ passageId: side.passageId, quote: side.quote })}
      className="w-full rounded-lg border border-line bg-bg/60 p-3 text-left transition hover:border-accent/40"
    >
      {claim && claim !== side.quote && <p className="mb-1.5 text-sm text-ink">{claim}</p>}
      <p className="text-sm text-muted">
        <span className="mr-1.5 font-mono text-xs text-faint">{label}</span>“{side.quote}”
      </p>
      <p className="mt-1.5 truncate text-xs text-faint">
        {p ? `${p.docTitle} · ${p.source}` : side.passageId}
      </p>
    </button>
  );
}

function NotCovered({ state, onAsk }: { state: RunState; onAsk: (question: string) => void }) {
  // An empty report can also mean the researchers broke, which says nothing about the documents.
  const failed = Object.values(state.agents).some((a) => a.role === "researcher" && a.status === "failed");
  return (
    <div className="mx-auto max-w-[760px] px-6 py-8">
      <h1 className="text-2xl font-semibold tracking-tight text-balance">
        {failed ? "The research didn’t complete" : "The documents don’t cover this question"}
      </h1>
      <p className="mt-3 leading-relaxed text-muted">
        {failed
          ? "One or more researchers failed and the others found no evidence. The trace shows what went wrong."
          : `The researchers found nothing in the corpus that answers “${state.question}”, so there is no report rather than a guess. Add a document on the topic from the home page, or try a question the corpus does cover:`}
      </p>
      {!failed && (
        <ul className="mt-5 space-y-2">
          {SUGGESTIONS.map((s) => (
            <li key={s}>
              <button
                onClick={() => onAsk(s)}
                className="w-full rounded-lg border border-line px-4 py-2.5 text-left text-sm text-muted transition hover:border-accent/50 hover:text-ink"
              >
                {s}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Waiting({ state, findings, onAsk }: { state: RunState; findings: number; onAsk: (question: string) => void }) {
  const msg =
    state.status === "error"
      ? `The run failed: ${state.error}`
      : !state.plan.length
        ? "The planner is splitting your question into research angles…"
        : state.agents.writer
          ? "The writer is drafting the brief…"
          : `Researchers are gathering evidence · ${findings} findings so far`;
  return (
    <div className="mx-auto max-w-[760px] px-6 py-8">
      <p className={cx("text-sm", state.status === "error" ? "text-bad" : "text-muted")}>{msg}</p>
      {state.status === "error" && state.question && (
        <button onClick={() => onAsk(state.question)} className="mt-4 rounded-lg bg-accent px-5 py-2 text-sm font-semibold text-black">
          Run it again
        </button>
      )}
      {state.status !== "error" && (
        <div className="mt-6 space-y-3">
          <div className="shimmer h-7 w-2/3 rounded-md" />
          <div className="shimmer h-20 rounded-xl" />
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="shimmer h-4 rounded" style={{ width: `${88 - i * 9}%` }} />
          ))}
        </div>
      )}
    </div>
  );
}
