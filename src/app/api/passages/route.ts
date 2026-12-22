import { connection, type NextRequest } from "next/server";
import { getPassage } from "@/lib/corpus";

export async function GET(req: NextRequest) {
  await connection();
  const id = req.nextUrl.searchParams.get("id") ?? "";
  const passage = getPassage(id);
  if (!passage) return Response.json({ error: "Not found" }, { status: 404 });
  return Response.json({ passage });
}
