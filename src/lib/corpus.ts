import fs from "node:fs";
import path from "node:path";
import type { Passage, PassageHit } from "./types";
import { tokenize, truncate } from "./text";
import { DATA_DIR } from "./datadir";

// Corpus = seeded markdown files in /corpus plus documents users add at runtime
// (stored in <data dir>/corpus). Each paragraph becomes a passage with a stable id,
// which is what citations point at.

export interface CorpusDoc {
  id: string;
  title: string;
  source: string;
  published?: string;
  userAdded: boolean;
  words: number;
  body: string;
}

const SEED_DIR = path.join(process.cwd(), "corpus");
export const USER_DIR = path.join(DATA_DIR, "corpus");

function parseDoc(id: string, raw: string, userAdded: boolean): CorpusDoc {
  const meta: Record<string, string> = {};
  let body = raw.replace(/\r\n/g, "\n");
  const fm = body.match(/^---\n([\s\S]*?)\n---\n/);
  if (fm) {
    for (const line of fm[1].split("\n")) {
      const m = line.match(/^(\w+):\s*(.*)$/);
      if (m) meta[m[1]] = m[2].replace(/^"(.*)"$/, "$1");
    }
    body = body.slice(fm[0].length);
  }
  return {
    id,
    title: meta.title ?? id,
    source: meta.source ?? (userAdded ? "Added by you" : "Unknown source"),
    published: meta.published,
    userAdded,
    words: body.split(/\s+/).filter(Boolean).length,
    body: body.trim(),
  };
}

function readDir(dir: string, userAdded: boolean): CorpusDoc[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".md"))
    .sort()
    .map((f) => parseDoc(f.replace(/\.md$/, ""), fs.readFileSync(path.join(dir, f), "utf8"), userAdded));
}

function chunk(doc: CorpusDoc): Passage[] {
  const passages: Passage[] = [];
  let heading = "";
  let n = 0;
  for (const block of doc.body.split(/\n{2,}/)) {
    const text = block.trim();
    if (!text) continue;
    const h = text.match(/^#{1,4}\s+(.*)$/);
    if (h && !text.includes("\n")) {
      heading = h[1].trim();
      continue;
    }
    passages.push({
      id: `${doc.id}#${++n}`,
      docId: doc.id,
      docTitle: doc.title,
      source: doc.source,
      heading,
      text: text.replace(/\s*\n\s*/g, " "),
    });
  }
  return passages;
}

// ---------- BM25 ----------

class Bm25Index {
  private docs: { passage: Passage; tf: Map<string, number>; len: number }[] = [];
  private df = new Map<string, number>();
  private avgLen = 0;
  constructor(passages: Passage[], private k1 = 1.4, private b = 0.75) {
    for (const p of passages) {
      // Headings and titles count toward the passage, so "Retention and expansion"
      // helps a paragraph that never repeats those words.
      const terms = tokenize(`${p.heading} ${p.heading} ${p.docTitle} ${p.text}`);
      const tf = new Map<string, number>();
      for (const t of terms) tf.set(t, (tf.get(t) ?? 0) + 1);
      for (const t of tf.keys()) this.df.set(t, (this.df.get(t) ?? 0) + 1);
      this.docs.push({ passage: p, tf, len: terms.length });
    }
    this.avgLen = this.docs.reduce((s, d) => s + d.len, 0) / Math.max(1, this.docs.length);
  }
  search(query: string, k = 6): { passage: Passage; score: number }[] {
    const q = [...new Set(tokenize(query))];
    const N = this.docs.length;
    const scored = this.docs.map((d) => {
      let score = 0;
      for (const t of q) {
        const f = d.tf.get(t);
        if (!f) continue;
        const df = this.df.get(t) ?? 0;
        const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
        score += idf * ((f * (this.k1 + 1)) / (f + this.k1 * (1 - this.b + (this.b * d.len) / this.avgLen)));
      }
      return { passage: d.passage, score };
    });
    return scored
      .filter((s) => s.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, k);
  }
}

// ---------- Cached corpus ----------

interface Loaded {
  docs: CorpusDoc[];
  passages: Map<string, Passage>;
  index: Bm25Index;
  stamp: string;
}

const g = globalThis as unknown as { __tracerCorpus?: Loaded };

function stampOf(dir: string): string {
  if (!fs.existsSync(dir)) return "";
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".md"))
    .map((f) => f + fs.statSync(path.join(dir, f)).mtimeMs)
    .join("|");
}

function dirStamp(): string {
  return `${stampOf(SEED_DIR)}#${stampOf(USER_DIR)}`;
}

export function loadCorpus(): Loaded {
  const stamp = dirStamp();
  if (g.__tracerCorpus && g.__tracerCorpus.stamp === stamp) return g.__tracerCorpus;
  const docs = [...readDir(SEED_DIR, false), ...readDir(USER_DIR, true)];
  const all = docs.flatMap(chunk);
  const loaded: Loaded = {
    docs,
    passages: new Map(all.map((p) => [p.id, p])),
    index: new Bm25Index(all),
    stamp,
  };
  g.__tracerCorpus = loaded;
  return loaded;
}

export function searchCorpus(query: string, k = 6): PassageHit[] {
  return loadCorpus()
    .index.search(query, k)
    .map(({ passage, score }) => ({
      id: passage.id,
      docTitle: passage.docTitle,
      heading: passage.heading,
      score: Math.round(score * 100) / 100,
      snippet: truncate(passage.text, 220),
    }));
}

export function getPassage(id: string): Passage | undefined {
  return loadCorpus().passages.get(id);
}

export function addUserDoc(title: string, body: string): CorpusDoc {
  fs.mkdirSync(USER_DIR, { recursive: true });
  const slug =
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 48) || "document";
  let id = `user-${slug}`;
  let i = 2;
  while (fs.existsSync(path.join(USER_DIR, `${id}.md`))) id = `user-${slug}-${i++}`;
  const safeTitle = title.replace(/[\r\n"]/g, " ").trim();
  const raw = `---\ntitle: "${safeTitle}"\nsource: Added by you\npublished: ${new Date().toISOString().slice(0, 7)}\n---\n${body.trim()}\n`;
  fs.writeFileSync(path.join(USER_DIR, `${id}.md`), raw, "utf8");
  return parseDoc(id, raw, true);
}

export function deleteUserDoc(id: string): boolean {
  if (!/^user-[a-z0-9-]+$/.test(id)) return false;
  const file = path.join(USER_DIR, `${id}.md`);
  if (!fs.existsSync(file)) return false;
  fs.unlinkSync(file);
  return true;
}
