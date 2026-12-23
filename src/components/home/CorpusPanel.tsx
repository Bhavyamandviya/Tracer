"use client";

import { useCallback, useEffect, useState } from "react";
import { Card } from "../ui";

interface DocMeta {
  id: string;
  title: string;
  source: string;
  published?: string;
  userAdded: boolean;
  words: number;
}

export function CorpusPanel() {
  const [docs, setDocs] = useState<DocMeta[] | null>(null);
  const [passages, setPassages] = useState(0);
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    fetch("/api/corpus")
      .then((r) => r.json())
      .then((d) => {
        setDocs(d.docs);
        setPassages(d.passages);
      });
  }, []);
  useEffect(load, [load]);

  async function add() {
    setError(null);
    const res = await fetch("/api/corpus", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title, body }),
    });
    const data = await res.json();
    if (!res.ok) return setError(data.error);
    setTitle("");
    setBody("");
    setAdding(false);
    load();
  }

  async function remove(id: string) {
    await fetch(`/api/corpus/${id}`, { method: "DELETE" });
    load();
  }

  return (
    <Card
      title="Corpus"
      right={
        <button onClick={() => setAdding((v) => !v)} className="text-xs font-medium text-accent hover:underline">
          {adding ? "Cancel" : "+ Add a document"}
        </button>
      }
    >
      {adding && (
        <div className="space-y-2 border-b border-line p-4">
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Title"
            className="w-full rounded-lg border border-line bg-bg px-3 py-2 text-sm outline-none focus:border-accent/50"
          />
          <textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            rows={6}
            placeholder="Paste text or markdown. Use ## headings and blank lines between paragraphs; each paragraph becomes a citable passage."
            className="w-full rounded-lg border border-line bg-bg px-3 py-2 text-sm outline-none focus:border-accent/50"
          />
          {error && <p className="text-xs text-bad">{error}</p>}
          <button onClick={add} className="rounded-lg bg-accent px-4 py-1.5 text-sm font-semibold text-black">
            Add to corpus
          </button>
        </div>
      )}
      <p className="px-4 pt-3 text-xs leading-relaxed text-faint">
        Illustrative SaaS pricing and growth reports written for this library; some disagree on purpose, so the critic
        has something to find. {docs && `${docs.length} documents, ${passages} passages.`}
      </p>
      <ul className="max-h-[420px] divide-y divide-line overflow-y-auto">
        {(docs ?? []).map((d) => (
          <li key={d.id} className="group flex items-start gap-3 px-4 py-2.5">
            <span className="mt-1 font-mono text-[10px] text-faint">{d.words}w</span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm">{d.title}</p>
              <p className="truncate text-xs text-faint">
                {d.source}
                {d.published && ` · ${d.published}`}
              </p>
            </div>
            {d.userAdded && (
              <button onClick={() => remove(d.id)} className="text-xs text-faint opacity-0 transition group-hover:opacity-100 hover:text-bad">
                Remove
              </button>
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}
