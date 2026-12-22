import type { Claim, ClaimJudgment, Finding, PassageHit, Report, SubQuestion } from "../types";
import { contentTerms, overlap, sleep, splitSentences, tokenize } from "../text";
import { allClaims, type Engine } from "./context";
import { findNumericContradictions } from "./verify";

// The offline engine runs the same pipeline with deterministic heuristics instead
// of an LLM: facet planning, BM25 search, extractive note-taking, lexical support
// checks and numeric contradiction detection. It exists so the full product can be
// demoed without an API key. It is paced (TRACER_DEMO_PACE) so the live view is watchable.

const PACE = Number(process.env.TRACER_DEMO_PACE ?? "1");
const pace = (ms: number) => sleep(ms * PACE);

const FACETS = [
  {
    title: "Evidence & benchmarks",
    question: "What do benchmarks and measured data say?",
    cue: "benchmark median average data",
    numeric: true,
  },
  {
    title: "Risks & failure modes",
    question: "What goes wrong, and what does it cost?",
    cue: "risk harder surprise trade-off",
    numeric: false,
  },
  {
    title: "What works in practice",
    question: "Which approaches worked, and how were they rolled out?",
    cue: "worked rollout guardrails practice",
    numeric: false,
  },
  {
    title: "Caveats & counter-evidence",
    question: "Where is the evidence disputed or dependent on context?",
    cue: "controlled caveat mislead regardless",
    numeric: false,
  },
];

function keywords(question: string): string {
  return question
    .replace(/[?]/g, "")
    .split(/\s+/)
    .filter((w) => tokenize(w).length > 0)
    .join(" ");
}

function scoreSentence(sentence: string, qTerms: Set<string>, cueTerms: Set<string>, numeric: boolean): number {
  const terms = contentTerms(sentence);
  let q = 0;
  let c = 0;
  for (const t of terms) {
    if (qTerms.has(t)) q++;
    if (cueTerms.has(t)) c++;
  }
  // A finding must touch the question itself; facet cues only rank among relevant sentences.
  if (q === 0) return 0;
  let score = q * 2 + c * 1.2;
  if (numeric && /\d/.test(sentence)) score += 2;
  if (sentence.length < 60) score -= 1;
  return score;
}

export const offlineEngine: Engine = {
  kind: "offline",

  async plan(ctx) {
    ctx.thought("planner", "Splitting the question into four research angles: evidence, risks, practice and caveats.");
    await pace(700);
    const kw = keywords(ctx.question);
    const subs: SubQuestion[] = FACETS.map((f, i) => ({
      id: `researcher-${i + 1}`,
      title: f.title,
      question: f.question,
      queries: [`${kw} ${f.cue}`],
    }));
    await pace(400);
    return subs;
  },

  async research(ctx, sq) {
    const agent = sq.id;
    const facet = FACETS.find((f) => f.title === sq.title) ?? FACETS[0];
    const qTerms = contentTerms(ctx.question);
    const cueTerms = contentTerms(facet.cue);
    const idx = Number(agent.split("-")[1] ?? 1);

    await pace(300 + idx * 220);
    ctx.thought(agent, `Looking for ${facet.title.toLowerCase()} relevant to the question.`);
    const first = ctx.search(agent, sq.queries[0]);
    await pace(650);

    // Refine with the heading of the best hit, the way a person would follow a lead.
    const lead = first.find((h) => h.heading)?.heading ?? "";
    let merged: PassageHit[] = first;
    if (lead) {
      const second = ctx.search(agent, `${keywords(ctx.question)} ${lead}`);
      const byId = new Map<string, PassageHit>();
      for (const h of [...first, ...second]) {
        const prev = byId.get(h.id);
        byId.set(h.id, prev ? { ...prev, score: prev.score + h.score } : h);
      }
      merged = [...byId.values()].sort((a, b) => b.score - a.score);
      await pace(600);
    }

    // Prefer passages no other researcher has claimed, so the team covers more ground.
    const fresh = merged.filter((h) => !ctx.claimed.has(h.id));
    const toRead = [...fresh, ...merged.filter((h) => ctx.claimed.has(h.id))].slice(0, 3);
    for (const h of toRead) ctx.claimed.add(h.id);

    const candidates: { finding: Finding; score: number }[] = [];
    for (const h of toRead) {
      const p = ctx.readPassage(agent, h.id);
      await pace(450);
      if (!p) continue;
      for (const s of splitSentences(p.text)) {
        candidates.push({
          finding: { claim: s, citation: { passageId: p.id, quote: s } },
          score: scoreSentence(s, qTerms, cueTerms, facet.numeric),
        });
      }
    }

    const picked: Finding[] = [];
    const usedPassages = new Set<string>();
    for (const c of candidates.sort((a, b) => b.score - a.score)) {
      if (picked.length >= 3 || c.score <= 1) break;
      if (usedPassages.has(c.finding.citation.passageId)) continue;
      usedPassages.add(c.finding.citation.passageId);
      picked.push(c.finding);
    }
    ctx.thought(agent, picked.length ? `Kept ${picked.length} findings from ${toRead.length} passages read.` : "Nothing in the corpus answers this angle well.");
    await pace(300);
    return picked;
  },

  async write(ctx, plan, findings) {
    ctx.thought("writer", "Grouping findings by research angle and picking the strongest for the summary.");
    await pace(800);
    let n = 0;
    const seenQuotes = new Set<string>();
    const sections = plan
      .map((sq) => ({
        heading: sq.title,
        claims: (findings.get(sq.id) ?? [])
          .filter((f) => {
            if (seenQuotes.has(f.citation.quote)) return false;
            seenQuotes.add(f.citation.quote);
            return true;
          })
          .map<Claim>((f) => ({ id: `c${++n}`, text: f.claim, citations: [f.citation] })),
      }))
      .filter((s) => s.claims.length > 0);

    const qTerms = ctx.question;
    const summary = sections
      .map((s) => [...s.claims].sort((a, b) => overlap(qTerms, b.text) - overlap(qTerms, a.text))[0])
      .filter(Boolean)
      .slice(0, 3)
      .map<Claim>((c) => ({ id: `c${++n}`, text: c.text, citations: c.citations }));

    await pace(500);
    const report: Report = { title: ctx.question, summary, sections };
    return report;
  },

  async critique(ctx, report, checks) {
    const agent = "critic";
    const claims = allClaims(report);
    ctx.thought(agent, "Cross-checking numeric claims against other sources in the corpus.");
    // Re-search around each numeric claim so disagreements outside the team's reading surface too.
    const numeric = [...new Map(claims.filter((c) => /\d+%/.test(c.text)).map((c) => [c.text, c])).values()].slice(0, 4);
    for (const c of numeric) {
      const hits = ctx.search(agent, c.text, 4);
      await pace(350);
      for (const h of hits.slice(0, 2)) if (!ctx.read.has(h.id)) ctx.readPassage(agent, h.id);
      await pace(250);
    }

    const qTerms = ctx.question;
    const judgments: ClaimJudgment[] = claims.map((c) => {
      const cs = checks.filter((k) => k.claimId === c.id);
      if (cs.length === 0 || cs.some((k) => k.quoteStatus === "missing")) {
        return { claimId: c.id, verdict: "unsupported", note: "The quoted text could not be found in the cited passage." };
      }
      const support = Math.max(...c.citations.map((cit) => overlap(c.text, cit.quote)));
      if (support < 0.6) return { claimId: c.id, verdict: "partial", note: "The claim goes beyond what the quoted text says." };
      if (cs.some((k) => k.quoteStatus === "fuzzy")) return { claimId: c.id, verdict: "partial", note: "The quote is close to the source but not word for word." };
      if (overlap(qTerms, c.text) < 0.1) return { claimId: c.id, verdict: "partial", note: "Accurately quoted, but only loosely related to the question." };
      return { claimId: c.id, verdict: "supported", note: "The claim restates the cited passage." };
    });

    const cited = new Set(claims.flatMap((c) => c.citations.map((x) => x.passageId)));
    const contradictions = findNumericContradictions([...ctx.read.values()]).filter(
      (x) => cited.has(x.a.passageId) || cited.has(x.b.passageId),
    );
    await pace(500);
    return { judgments, contradictions };
  },
};

