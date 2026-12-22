"use client";

import type { AgentRole } from "@/lib/types";
import type { AgentState, RunState } from "@/lib/reduce";
import { ROLE_COLOR } from "../ui";

interface NodeSpec {
  id: string;
  role: AgentRole;
  label: string;
  x: number;
  y: number;
  w: number;
}

const H = 54;
const VIEW_W = 720;
const VIEW_H = 300;

function layout(state: RunState): { nodes: NodeSpec[]; edges: [string, string][] } {
  const researchers =
    state.plan.length > 0
      ? state.plan.map((p) => ({ id: p.id, label: p.title }))
      : [1, 2, 3, 4].map((i) => ({ id: `researcher-${i}`, label: "Researcher" }));
  const n = researchers.length;
  const gap = Math.min(70, (VIEW_H - 16) / n);
  const top = VIEW_H / 2 - ((n - 1) * gap) / 2;
  const nodes: NodeSpec[] = [
    { id: "planner", role: "planner", label: "Planner", x: 4, y: VIEW_H / 2, w: 96 },
    ...researchers.map((r, i) => ({ id: r.id, role: "researcher" as const, label: r.label, x: 134, y: top + i * gap, w: 196 })),
    { id: "writer", role: "writer", label: "Writer", x: 364, y: VIEW_H / 2, w: 98 },
    { id: "verifier", role: "verifier", label: "Citations", x: 486, y: VIEW_H / 2, w: 108 },
    { id: "critic", role: "critic", label: "Critic", x: 616, y: VIEW_H / 2, w: 100 },
  ];
  const edges: [string, string][] = [
    ...researchers.map((r) => ["planner", r.id] as [string, string]),
    ...researchers.map((r) => [r.id, "writer"] as [string, string]),
    ["writer", "verifier"],
    ["verifier", "critic"],
  ];
  return { nodes, edges };
}

function toolCount(a?: AgentState) {
  return a ? a.steps.filter((s) => s.kind === "tool").length : 0;
}

function subtitle(a: AgentState | undefined, now: number, state: RunState): string {
  if (!a) return "waiting";
  // Short node captions; the trace shows the full summaries.
  if (a.status === "done") {
    if (a.role === "planner") return `${state.plan.length} angles`;
    if (a.role === "verifier") return `${state.checks.filter((c) => c.quoteStatus === "exact").length}/${state.checks.length} exact`;
    if (a.role === "critic") {
      const k = state.contradictions.length;
      return k ? `${k} conflict${k > 1 ? "s" : ""}` : "no conflicts";
    }
  }
  if (a.status === "running") {
    const calls = toolCount(a);
    const secs = ((now - a.startedAt) / 1000).toFixed(1);
    return calls ? `working · ${calls} tool calls` : `working · ${secs}s`;
  }
  return a.summary ?? a.status;
}

export function AgentGraph({
  state,
  selected,
  onSelect,
}: {
  state: RunState;
  selected: string | null;
  onSelect: (id: string | null) => void;
}) {
  const { nodes, edges } = layout(state);
  const byId = new Map(nodes.map((n) => [n.id, n]));

  return (
    <svg viewBox={`0 0 ${VIEW_W} ${VIEW_H}`} className="h-auto w-full select-none" role="img" aria-label="Agent graph">
      {edges.map(([from, to]) => {
        const a = byId.get(from)!;
        const b = byId.get(to)!;
        const x1 = a.x + a.w;
        const x2 = b.x;
        const mid = (x1 + x2) / 2;
        const src = state.agents[from];
        const dst = state.agents[to];
        const active = dst?.status === "running" || (src?.status === "running" && to !== "writer" && from !== "planner");
        const done = dst && dst.status !== "running";
        const color = active ? ROLE_COLOR[b.role] : done ? "rgb(255 255 255 / .28)" : "rgb(255 255 255 / .08)";
        return (
          <path
            key={`${from}-${to}`}
            d={`M ${x1} ${a.y} C ${mid} ${a.y}, ${mid} ${b.y}, ${x2} ${b.y}`}
            fill="none"
            stroke={color}
            strokeWidth={active ? 1.8 : 1.2}
            className={active ? "edge-active" : undefined}
          />
        );
      })}
      {nodes.map((n) => {
        const a = state.agents[n.id] as AgentState | undefined;
        const color = ROLE_COLOR[n.role];
        const status: AgentState["status"] | "pending" = a?.status ?? "pending";
        const isSel = selected === n.id;
        const failed = status === "failed";
        const stroke = failed ? "var(--color-bad)" : status === "pending" ? "rgb(255 255 255 / .12)" : color;
        return (
          <g
            key={n.id}
            transform={`translate(${n.x} ${n.y - H / 2})`}
            className="cursor-pointer"
            onClick={() => onSelect(isSel ? null : n.id)}
            opacity={status === "pending" ? 0.55 : 1}
          >
            {status === "running" && (
              <rect className="node-ring" width={n.w} height={H} rx={11} fill="none" stroke={color} strokeWidth={1.5} />
            )}
            <rect
              width={n.w}
              height={H}
              rx={11}
              fill={isSel ? `color-mix(in srgb, ${color} 16%, #0c1015)` : "#0f141a"}
              stroke={stroke}
              strokeWidth={isSel ? 2 : 1.2}
              strokeDasharray={status === "pending" ? "4 4" : undefined}
            />
            <circle cx={14} cy={18} r={3.5} fill={failed ? "var(--color-bad)" : status === "pending" ? "#3a4450" : color} />
            <text x={24} y={22} fontSize={13} fontWeight={600} fill="#e8edf2">
              {(() => {
                const max = Math.floor((n.w - 26) / 7.3);
                return n.label.length > max ? n.label.slice(0, max - 1) + "…" : n.label;
              })()}
            </text>
            <text x={12} y={41} fontSize={11.5} fill={failed ? "var(--color-bad)" : "#8b96a3"} fontFamily="var(--font-geist-mono)">
              {(() => {
                const s = subtitle(a, state.t, state);
                const max = Math.floor(n.w / 6.9) - 2;
                return s.length > max ? s.slice(0, max - 1) + "…" : s;
              })()}
            </text>
            {status === "done" && n.role === "verifier" && (
              <text x={n.w - 16} y={21} fontSize={12} fill="var(--color-ok)">
                ✓
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}
