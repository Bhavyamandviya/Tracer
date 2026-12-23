// Records the suggested questions as example runs in examples/runs, using the
// offline engine (no API key needed), so a fresh deploy has runs to replay.
// Usage: npx tsx scripts/record-examples.ts
import fs from "node:fs";
import path from "node:path";

const QUESTIONS: [string, string][] = [
  ["example-seat-to-usage", "Should an early-stage B2B SaaS move from seat-based to usage-based pricing?"],
  ["example-trial-vs-freemium", "Free trial or freemium: which converts better for a developer tool?"],
  ["example-first-90-days", "What actually reduces churn in the first 90 days?"],
  ["example-ai-pricing", "How should we price AI features without destroying gross margin?"],
];

async function main() {
  // The offline engine reads its pace at import time; keep real pacing so replays show realistic timings.
  process.env.TRACER_DEMO_PACE ??= "1";
  const { offlineEngine } = await import("../src/lib/engine/offline");
  const { runPipeline } = await import("../src/lib/engine/orchestrator");
  const dir = path.join(process.cwd(), "examples", "runs");
  fs.mkdirSync(dir, { recursive: true });

  await Promise.all(
    QUESTIONS.map(async ([id, question], i) => {
      const createdAt = new Date(Date.now() - (QUESTIONS.length - i) * 60_000).toISOString();
      const events: Record<string, unknown>[] = [];
      const t0 = Date.now();
      const emit = (input: Record<string, unknown>) => events.push({ ...input, seq: events.length, t: Date.now() - t0 });
      await runPipeline(offlineEngine, question, emit as never, new AbortController().signal);
      const last = events.at(-1);
      if (last?.type !== "run.finished") throw new Error(`${id} ended with ${JSON.stringify(last)}`);
      fs.writeFileSync(path.join(dir, `${id}.json`), JSON.stringify({ id, createdAt, events }, null, 1) + "\n");
      console.log(`${id}: ${events.length} events, ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    }),
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
