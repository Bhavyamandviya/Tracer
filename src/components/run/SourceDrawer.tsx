"use client";

import { useEffect, useState } from "react";
import type { Passage } from "@/lib/types";
import type { RunState } from "@/lib/reduce";
import { Pill, VERDICT_COLOR } from "../ui";
import type { OpenSource } from "./ReportView";

function findSpan(text: string, quote?: string): [number, number] | undefined {
  if (!quote) return;
  const q = quote.trim().replace(/^["“]|["”]$/g, "");
  const i = text.toLowerCase().indexOf(q.toLowerCase());
  return i >= 0 ? [i, i + q.length] : undefined;
}

export function SourceDrawer({ open, state, onClose }: { open: OpenSource | null; state: RunState; onClose: () => void }) {
  const [fetched, setFetched] = useState<Record<string, Passage>>({});
  const pid = open?.passageId;
  const passage = pid ? state.passages[pid] ?? fetched[pid] : undefined;

  useEffect(() => {
    if (!pid || state.passages[pid] || fetched[pid]) return;
    fetch(`/api/passages?id=${encodeURIComponent(pid)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d && setFetched((f) => ({ ...f, [pid]: d.passage })));
  }, [pid, state.passages, fetched]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  if (!open) return null;
  const check = open.claimId ? state.checks.find((c) => c.claimId === open.claimId && c.passageId === open.passageId) : undefined;
  const judgment = open.claimId ? state.judgments[open.claimId] : undefined;
  const span = passage ? (check?.span ?? findSpan(passage.text, open.quote)) : undefined;
  const conflicts = state.contradictions.filter((x) => x.a.passageId === pid || x.b.passageId === pid);
  const claim = open.claimId
    ? [...(state.report?.summary ?? []), ...(state.report?.sections.flatMap((s) => s.claims) ?? [])].find((c) => c.id === open.claimId)
    : undefined;

  return (
    <>
      <div className="fixed inset-0 z-40 bg-black/40" onClick={onClose} />
      <aside className="fixed top-0 right-0 bottom-0 z-50 flex w-full max-w-[520px] flex-col border-l border-line-strong bg-panel shadow-2xl">
        <div className="flex items-start gap-3 border-b border-line px-5 py-4">
          <div className="min-w-0 flex-1">
            <p className="font-mono text-xs text-accent">{pid}</p>
            <h3 className="mt-1 font-semibold">{passage?.docTitle ?? "Loading…"}</h3>
            {passage && (
              <p className="text-sm text-muted">
                {passage.source} · §{passage.heading || "intro"}
              </p>
            )}
          </div>
          <button onClick={onClose} className="rounded-md px-2 py-1 text-muted hover:bg-panel-2 hover:text-ink" aria-label="Close">
            ✕
          </button>
        </div>
        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-5">
          {claim && (
            <div>
              <p className="text-xs font-semibold tracking-wide text-muted uppercase">Claim</p>
              <p className="mt-1 text-sm">{claim.text}</p>
            </div>
          )}
          {(check || judgment) && (
            <div className="flex flex-wrap gap-2">
              {check && (
                <Pill color={check.quoteStatus === "exact" ? "var(--color-verifier)" : check.quoteStatus === "fuzzy" ? "var(--color-warn)" : "var(--color-bad)"}>
                  {check.quoteStatus === "exact"
                    ? "Quote found word for word"
                    : check.quoteStatus === "fuzzy"
                      ? `Quote ~${Math.round(check.matchScore * 100)}% match`
                      : "Quote not found in source"}
                </Pill>
              )}
              {judgment && <Pill color={VERDICT_COLOR[judgment.verdict]}>Critic: {judgment.verdict}</Pill>}
            </div>
          )}
          {judgment && <p className="text-sm text-muted">{judgment.note}</p>}
          <div>
            <p className="text-xs font-semibold tracking-wide text-muted uppercase">Source passage</p>
            {passage ? (
              <p className="mt-2 rounded-lg border border-line bg-bg/60 p-4 text-[15px] leading-relaxed text-ink/85">
                {span ? (
                  <>
                    {passage.text.slice(0, span[0])}
                    <mark className={check?.quoteStatus === "fuzzy" ? "quote quote-fuzzy" : "quote"}>{passage.text.slice(span[0], span[1])}</mark>
                    {passage.text.slice(span[1])}
                  </>
                ) : (
                  passage.text
                )}
              </p>
            ) : (
              <div className="shimmer mt-2 h-32 rounded-lg" />
            )}
            {open.quote && passage && !span && (
              <p className="mt-2 text-sm text-bad">The cited quote does not appear in this passage: “{open.quote}”</p>
            )}
          </div>
          {conflicts.length > 0 && (
            <div>
              <p className="text-xs font-semibold tracking-wide text-bad uppercase">Disputed by another source</p>
              {conflicts.map((x) => {
                const other = x.a.passageId === pid ? x.b : x.a;
                const op = state.passages[other.passageId];
                return (
                  <div key={x.id} className="mt-2 rounded-lg border border-bad/25 p-3 text-sm">
                    <p className="text-muted">“{other.quote}”</p>
                    <p className="mt-1 text-xs text-faint">{op ? `${op.docTitle} · ${op.source}` : other.passageId}</p>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </aside>
    </>
  );
}
