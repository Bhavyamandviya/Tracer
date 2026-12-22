"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { PassageHit } from "@/lib/types";
import type { RunState } from "@/lib/reduce";
import { ROLE_COLOR, cx } from "../ui";

type Row =
  | { key: string; t: number; agent: string; kind: "start" | "finish"; text: string }
  | { key: string; t: number; agent: string; kind: "thought"; text: string }
  | { key: string; t: number; agent: string; kind: "tool"; tool: string; input: Record<string, unknown>; summary?: string; hits?: PassageHit[]; isError?: boolean; pending: boolean };

function fmtInput(tool: string, input: Record<string, unknown>) {
  if (tool === "search_corpus") return `"${String(input.query ?? "")}"`;
  if (tool === "read_passage") return String(input.passage_id ?? "");
  return Object.entries(input)
    .map(([k, v]) => `${k}=${JSON.stringify(v)}`)
    .join(", ");
}

export function Trace({
  state,
  filter,
  onClearFilter,
  onOpenPassage,
  follow,
}: {
  state: RunState;
  filter: string | null;
  onClearFilter: () => void;
  onOpenPassage: (id: string) => void;
  follow: boolean;
}) {
  const [open, setOpen] = useState<Set<string>>(new Set());
  const scroller = useRef<HTMLDivElement>(null);

  const rows = useMemo(() => {
    const out: Row[] = [];
    for (const id of state.order) {
      const a = state.agents[id];
      if (filter && id !== filter) continue;
      out.push({ key: `${id}-start`, t: a.startedAt, agent: id, kind: "start", text: a.detail ?? "started" });
      a.steps.forEach((s, i) => {
        if (s.kind === "thought") out.push({ key: `${id}-${i}`, t: s.t, agent: id, kind: "thought", text: s.text });
        else
          out.push({
            key: `${id}-${s.callId}`,
            t: s.t,
            agent: id,
            kind: "tool",
            tool: s.tool,
            input: s.input,
            summary: s.result?.summary,
            hits: s.result?.hits,
            isError: s.result?.isError,
            pending: !s.result,
          });
      });
      if (a.finishedAt != null) out.push({ key: `${id}-finish`, t: a.finishedAt, agent: id, kind: "finish", text: a.summary ?? "done" });
    }
    return out.sort((x, y) => x.t - y.t);
  }, [state, filter]);

  useEffect(() => {
    if (follow && scroller.current) scroller.current.scrollTop = scroller.current.scrollHeight;
  }, [rows.length, follow]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {filter && (
        <div className="flex items-center gap-2 border-b border-line px-4 py-2 text-xs text-muted">
          Showing only <span className="font-medium text-ink">{state.agents[filter]?.label ?? filter}</span>
          <button onClick={onClearFilter} className="ml-auto text-accent hover:underline">
            Show all agents
          </button>
        </div>
      )}
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto px-2 py-2 font-mono text-[12px] leading-relaxed">
        {rows.length === 0 && <p className="px-2 py-6 font-sans text-sm text-faint">The trace fills in as agents work.</p>}
        {rows.map((r) => {
          const a = state.agents[r.agent];
          const color = ROLE_COLOR[a.role];
          const expandable = r.kind === "tool" && (r.hits?.length ?? 0) > 0;
          const isOpen = open.has(r.key);
          return (
            <div key={r.key} className="rounded-md px-2 py-1 hover:bg-white/[0.025]">
              <div
                className={cx("flex items-start gap-2", expandable && "cursor-pointer")}
                onClick={() => {
                  if (!expandable) return;
                  const next = new Set(open);
                  if (isOpen) next.delete(r.key);
                  else next.add(r.key);
                  setOpen(next);
                }}
              >
                <span className="w-12 shrink-0 text-right text-faint">{(r.t / 1000).toFixed(1)}s</span>
                <span className="w-24 shrink-0 truncate" style={{ color }} title={a.label}>
                  {a.role === "researcher" ? a.id.replace("researcher-", "R") + " " + a.label : a.label}
                </span>
                <span className="min-w-0 flex-1">
                  {r.kind === "start" && <span className="text-muted">▸ {r.text}</span>}
                  {r.kind === "finish" && <span className={a.status === "failed" ? "text-bad" : "text-ok"}>✓ {r.text}</span>}
                  {r.kind === "thought" && <span className="font-sans text-[12.5px] text-muted italic">{r.text}</span>}
                  {r.kind === "tool" && (
                    <>
                      <span className="text-ink">{r.tool}</span>
                      <span className="text-faint">(</span>
                      <span className="text-accent/90">{fmtInput(r.tool, r.input)}</span>
                      <span className="text-faint">)</span>
                      {r.pending ? (
                        <span className="ml-2 text-faint">…</span>
                      ) : (
                        <span className={cx("ml-2", r.isError ? "text-bad" : "text-faint")}>
                          → {r.summary}
                          {expandable && <span className="ml-1 text-faint">{isOpen ? "▾" : "▸"}</span>}
                        </span>
                      )}
                    </>
                  )}
                </span>
              </div>
              {expandable && isOpen && (
                <ul className="mt-1 mb-1 ml-[8.5rem] space-y-1">
                  {r.kind === "tool" &&
                    r.hits!.map((h) => (
                      <li key={h.id}>
                        <button
                          onClick={() => onOpenPassage(h.id)}
                          className="w-full rounded-md border border-line bg-bg/60 px-2.5 py-1.5 text-left font-sans hover:border-accent/40"
                        >
                          <span className="font-mono text-[11px] text-accent">{h.id}</span>
                          <span className="ml-2 text-[11px] text-faint">score {h.score}</span>
                          <span className="block text-[12px] text-muted">{h.snippet}</span>
                        </button>
                      </li>
                    ))}
                </ul>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
