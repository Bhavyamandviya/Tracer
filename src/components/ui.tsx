import Link from "next/link";
import type { ReactNode } from "react";
import type { AgentRole, Verdict } from "@/lib/types";

export const ROLE_COLOR: Record<AgentRole, string> = {
  planner: "var(--color-planner)",
  researcher: "var(--color-researcher)",
  writer: "var(--color-writer)",
  verifier: "var(--color-verifier)",
  critic: "var(--color-critic)",
};

export const VERDICT_COLOR: Record<Verdict, string> = {
  supported: "var(--color-ok)",
  partial: "var(--color-warn)",
  unsupported: "var(--color-bad)",
};

export function cx(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(" ");
}

export function Logo({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="4" cy="12" r="2.4" fill="var(--color-planner)" />
      <circle cx="12" cy="5" r="2.4" fill="var(--color-accent)" />
      <circle cx="12" cy="12" r="2.4" fill="var(--color-accent)" />
      <circle cx="12" cy="19" r="2.4" fill="var(--color-accent)" />
      <circle cx="20" cy="12" r="2.4" fill="var(--color-writer)" />
      <path d="M6 11 10 6M6 12h4M6 13l4 5M14 6l4 5M14 12h4M14 18l4-5" stroke="rgb(255 255 255 / .35)" strokeWidth="1.2" />
    </svg>
  );
}

export function NavBar({ right }: { right?: ReactNode }) {
  return (
    <header className="sticky top-0 z-30 border-b border-line bg-bg/80 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-[1440px] items-center gap-6 px-5">
        <Link href="/" className="flex items-center gap-2.5 font-semibold tracking-tight">
          <Logo />
          <span>Tracer</span>
        </Link>
        <span className="hidden text-sm text-faint md:block">Multi-agent research with verified citations</span>
        <div className="ml-auto flex items-center gap-3">{right}</div>
      </div>
    </header>
  );
}

export function Pill({ children, color, className }: { children: ReactNode; color?: string; className?: string }) {
  return (
    <span
      className={cx("inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium", className)}
      style={{
        borderColor: color ? `color-mix(in srgb, ${color} 35%, transparent)` : "var(--color-line-strong)",
        color: color ?? "var(--color-muted)",
        background: color ? `color-mix(in srgb, ${color} 9%, transparent)` : "transparent",
      }}
    >
      {children}
    </span>
  );
}

export function Dot({ color, pulse }: { color: string; pulse?: boolean }) {
  return (
    <span className="relative inline-flex h-2 w-2">
      {pulse && <span className="absolute inline-flex h-full w-full animate-ping rounded-full opacity-60" style={{ background: color }} />}
      <span className="relative inline-flex h-2 w-2 rounded-full" style={{ background: color }} />
    </span>
  );
}

export function Card({ children, className, title, right }: { children: ReactNode; className?: string; title?: ReactNode; right?: ReactNode }) {
  return (
    <section className={cx("rounded-xl border border-line bg-panel/90", className)}>
      {title && (
        <div className="flex items-center gap-3 border-b border-line px-4 py-2.5">
          <h2 className="text-[13px] font-medium tracking-wide text-muted uppercase">{title}</h2>
          <div className="ml-auto">{right}</div>
        </div>
      )}
      {children}
    </section>
  );
}

export function fmtMs(ms?: number) {
  if (ms == null) return "–";
  if (ms < 1000) return `${ms} ms`;
  const s = ms / 1000;
  return s < 60 ? `${s.toFixed(1)} s` : `${Math.floor(s / 60)}m ${Math.round(s % 60)}s`;
}

export function timeAgo(iso: string) {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString();
}
