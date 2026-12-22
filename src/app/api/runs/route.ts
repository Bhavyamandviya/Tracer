import { connection } from "next/server";
import { z } from "zod";
import { MODEL } from "@/lib/engine/claude";
import { claudeAvailable, defaultEngine, listRuns, startRun } from "@/lib/runs";

export async function GET() {
  await connection();
  return Response.json({
    runs: listRuns(),
    engine: { default: defaultEngine(), claudeAvailable: claudeAvailable(), model: MODEL },
  });
}

const Body = z.object({
  question: z.string().trim().min(8).max(400),
  engine: z.enum(["offline", "claude"]).optional(),
});

export async function POST(req: Request) {
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Ask a question of 8 to 400 characters." }, { status: 400 });
  const engine = parsed.data.engine ?? defaultEngine();
  if (engine === "claude" && !claudeAvailable()) {
    return Response.json({ error: "Claude engine needs ANTHROPIC_API_KEY. See .env.example." }, { status: 400 });
  }
  const id = startRun(parsed.data.question, engine);
  return Response.json({ id }, { status: 201 });
}
