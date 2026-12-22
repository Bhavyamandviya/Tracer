import { connection } from "next/server";
import { z } from "zod";
import { addUserDoc, loadCorpus } from "@/lib/corpus";

export async function GET() {
  await connection();
  const { docs, passages } = loadCorpus();
  return Response.json({
    docs: docs.map((d) => ({ id: d.id, title: d.title, source: d.source, published: d.published, userAdded: d.userAdded, words: d.words })),
    passages: passages.size,
  });
}

const Body = z.object({
  title: z.string().trim().min(3).max(120),
  body: z.string().trim().min(200).max(40000),
});

export async function POST(req: Request) {
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return Response.json({ error: "Give the document a title and at least 200 characters of text." }, { status: 400 });
  }
  const doc = addUserDoc(parsed.data.title, parsed.data.body);
  return Response.json({ doc: { id: doc.id, title: doc.title } }, { status: 201 });
}
