import type { CitationCheck, Contradiction, Passage, Report } from "../types";
import { getPassage } from "../corpus";
import { contentTerms, splitSentences } from "../text";

// Deterministic checks. These run in every mode and do not trust the model:
// a citation is only "exact" if the quoted text is literally in the passage.

function words(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .split(/[^a-z0-9%$']+/)
    .filter(Boolean);
}

export function locateQuote(quote: string, passage: Passage): Omit<CitationCheck, "claimId" | "passageId"> {
  const q = quote.trim().replace(/^["'\u201c]|["'\u201d]$/g, "").replace(/\s+/g, " ");
  // Lower-casing and quote folding keep string length, so offsets map back to the original text.
  const hay = passage.text.toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"');
  const needle = q.toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"');
  const idx = needle.length >= 8 ? hay.indexOf(needle) : -1;
  if (idx >= 0) return { quoteStatus: "exact", matchScore: 1, span: [idx, idx + needle.length] };

  // Fuzzy: best sentence (or pair of sentences) by in-order word coverage.
  const qWords = words(q);
  if (qWords.length === 0) return { quoteStatus: "missing", matchScore: 0 };
  const sentences = splitSentences(passage.text);
  const windows = [...sentences, ...sentences.slice(0, -1).map((s, i) => `${s} ${sentences[i + 1]}`)];
  let best = { score: 0, text: "" };
  for (const w of windows) {
    const ww = words(w);
    let j = 0;
    let hit = 0;
    for (const qw of qWords) {
      const k = ww.indexOf(qw, j);
      if (k >= 0) {
        hit++;
        j = k + 1;
      }
    }
    const score = hit / qWords.length;
    if (score > best.score) best = { score, text: w };
  }
  const start = best.text ? passage.text.indexOf(best.text) : -1;
  const span: [number, number] | undefined = start >= 0 ? [start, start + best.text.length] : undefined;
  if (best.score >= 0.8) return { quoteStatus: "fuzzy", matchScore: round(best.score), span };
  return { quoteStatus: "missing", matchScore: round(best.score) };
}

const round = (n: number) => Math.round(n * 100) / 100;

export function checkCitations(report: Report): CitationCheck[] {
  const checks: CitationCheck[] = [];
  const claims = [...report.summary, ...report.sections.flatMap((s) => s.claims)];
  for (const claim of claims) {
    for (const c of claim.citations) {
      const passage = getPassage(c.passageId);
      if (!passage) {
        checks.push({ claimId: claim.id, passageId: c.passageId, quoteStatus: "missing", matchScore: 0 });
        continue;
      }
      checks.push({ claimId: claim.id, passageId: c.passageId, ...locateQuote(c.quote, passage) });
    }
  }
  return checks;
}

// ---------- Numeric contradiction finder (offline critic) ----------
// Looks for two sources stating the same metric for the same kind of thing with
// clearly different numbers, e.g. "free trial conversion rate averages 18%" vs "9%".

const METRICS: { key: string; label: string; re: RegExp }[] = [
  { key: "nrr", label: "net revenue retention", re: /net revenue retention|\bnrr\b/i },
  { key: "trial", label: "free trial conversion", re: /trial conversion/i },
  { key: "churn", label: "churn reduction from onboarding", re: /churn(?:ed)? (?:by )?\d+% less|reduced? (?:\d+-day )?churn by/i },
  { key: "margin", label: "gross margin of AI features", re: /gross margins?/i },
];

const QUALIFIERS = ["usage", "seat", "trial", "freemium", "ai", "onboard", "activation", "first week", "developer"];

function numbers(s: string): number[] {
  return [...s.matchAll(/(\d+(?:\.\d+)?)\s?%/g)].map((m) => parseFloat(m[1]));
}

export function findNumericContradictions(passages: Passage[]): Contradiction[] {
  type Stmt = { passage: Passage; sentence: string; metric: (typeof METRICS)[number]; value: number; quals: Set<string> };
  const stmts: Stmt[] = [];
  for (const p of passages) {
    for (const sentence of splitSentences(p.text)) {
      const nums = numbers(sentence);
      if (nums.length === 0) continue;
      for (const metric of METRICS) {
        if (!metric.re.test(sentence)) continue;
        const lower = sentence.toLowerCase();
        const terms = contentTerms(sentence);
        const quals = new Set(QUALIFIERS.filter((q) => lower.includes(q) || terms.has(q)));
        // For "x% vs y%" comparisons, the first number belongs to the subject.
        stmts.push({ passage: p, sentence, metric, value: nums[0], quals });
      }
    }
  }
  const out: Contradiction[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < stmts.length; i++) {
    for (let j = i + 1; j < stmts.length; j++) {
      const a = stmts[i];
      const b = stmts[j];
      if (a.metric.key !== b.metric.key || a.passage.docId === b.passage.docId) continue;
      const shared = [...a.quals].filter((q) => b.quals.has(q));
      if (a.quals.size > 0 && b.quals.size > 0 && shared.length === 0) continue;
      const hi = Math.max(a.value, b.value);
      const lo = Math.min(a.value, b.value);
      // Material gap: 25% relative, or 8+ points (13 points of NRR matters even though it's ~10% relative).
      if (hi === 0 || ((hi - lo) / hi < 0.25 && hi - lo < 8)) continue;
      const key = [a.passage.docId, b.passage.docId, a.metric.key].sort().join("|");
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        id: `x${out.length + 1}`,
        topic: a.metric.label,
        a: { passageId: a.passage.id, quote: a.sentence },
        b: { passageId: b.passage.id, quote: b.sentence },
        note: `${a.passage.source.replace(/ \(fictional.*\)/, "")} reports ${a.value}% while ${b.passage.source.replace(/ \(fictional.*\)/, "")} reports ${b.value}%. Check how each sample and definition differs before relying on either number.`,
      });
    }
  }
  return out.slice(0, 4);
}
