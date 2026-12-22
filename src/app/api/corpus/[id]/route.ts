import { connection } from "next/server";
import { deleteUserDoc, loadCorpus } from "@/lib/corpus";

export async function GET(_req: Request, ctx: RouteContext<"/api/corpus/[id]">) {
  await connection();
  const { id } = await ctx.params;
  const doc = loadCorpus().docs.find((d) => d.id === id);
  if (!doc) return Response.json({ error: "Not found" }, { status: 404 });
  return Response.json({ doc });
}

export async function DELETE(_req: Request, ctx: RouteContext<"/api/corpus/[id]">) {
  const { id } = await ctx.params;
  return deleteUserDoc(id) ? Response.json({ ok: true }) : Response.json({ error: "Only documents you added can be removed." }, { status: 400 });
}
