import { connection } from "next/server";
import { runStream } from "@/lib/sse";

// Replays a stored run, or re-attaches to one still running on this instance.
export async function GET(_req: Request, ctx: RouteContext<"/api/runs/[id]/events">) {
  await connection();
  const { id } = await ctx.params;
  return runStream(id);
}
