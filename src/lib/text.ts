// Small text utilities shared by retrieval, the offline engine and the verifier.

const STOPWORDS = new Set(
  (
    "a an and are as at be been but by can could did do does doing for from had has have how i if in into is it its " +
    "itself just me more most my no nor not of on once only or other our out over own same should so some such than " +
    "that the their them then there these they this those through to too under until up very was we were what when " +
    "where which while who whom why will with would you your about above after again against all am any because " +
    "before below between both down during each few further here off s t don now also across most per vs versus " +
    "much many may might one two three"
  ).split(" "),
);

export function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

// Light suffix stripping: good enough to match "pricing"/"priced"/"prices".
export function stem(word: string): string {
  if (word.length <= 4) return word;
  for (const suffix of ["ations", "ation", "ings", "ing", "ies", "ers", "ed", "es", "er", "ly", "s"]) {
    if (word.endsWith(suffix) && word.length - suffix.length >= 3) {
      return suffix === "ies" ? word.slice(0, -3) + "y" : word.slice(0, -suffix.length);
    }
  }
  return word;
}

export function tokenize(text: string): string[] {
  return normalize(text)
    .replace(/[^a-z0-9%$.\- ]/g, " ")
    .split(/[\s.\-]+/)
    .filter((w) => w.length > 1 && !STOPWORDS.has(w))
    .map(stem);
}

export function contentTerms(text: string): Set<string> {
  return new Set(tokenize(text).filter((t) => !/^\d+%?$/.test(t)));
}

export function splitSentences(text: string): string[] {
  return text
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?])\s+(?=[A-Z0-9"])/)
    .map((s) => s.trim())
    .filter((s) => s.length > 20);
}

/** Share of `a`'s content terms that also appear in `b`. */
export function overlap(a: string, b: string): number {
  const ta = contentTerms(a);
  if (ta.size === 0) return 0;
  const tb = contentTerms(b);
  let hit = 0;
  for (const t of ta) if (tb.has(t)) hit++;
  return hit / ta.size;
}

export function truncate(text: string, n: number): string {
  return text.length <= n ? text : text.slice(0, n - 1).trimEnd() + "\u2026";
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
