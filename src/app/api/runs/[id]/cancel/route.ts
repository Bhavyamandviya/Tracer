import { cancelRun } from "@/lib/runs";

export async function POST(_req: Request, ctx: RouteContext<"/api/runs/[id]/cancel">) {
  const { id } = await ctx.params;
  return Response.json({ cancelled: cancelRun(id) });
}
