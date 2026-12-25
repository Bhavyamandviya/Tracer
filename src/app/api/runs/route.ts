import { connection } from "next/server";
import { z } from "zod";
import { MODEL } from "@/lib/engine/claude";
import { cancelRun, claudeAvailable, defaultEngine, listRuns, startRun } from "@/lib/runs";
import { EPHEMERAL } from "@/lib/datadir";
import { runStream } from "@/lib/sse";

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

// Starts a run and streams it in the same response (SSE), so the run stays on the instance
// that serves its viewer. The first frame, `event: run`, carries the id.
export async function POST(req: Request) {
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Ask a question of 8 to 400 characters." }, { status: 400 });
  const engine = parsed.data.engine ?? defaultEngine();
  if (engine === "claude" && !claudeAvailable()) {
    return Response.json({ error: "Claude agents aren't enabled on this site. Use the heuristic agents instead." }, { status: 400 });
  }
  const run = startRun(parsed.data.question, engine);
  return runStream(run.id, {
    intro: run,
    status: 201,
    // Locally the run carries on and can be re-attached to after a reload. On serverless
    // nobody could reach it again, so stop it.
    onDisconnect: EPHEMERAL ? () => cancelRun(run.id) : undefined,
  });
}
