import { addCards, listCards, listTags } from "@/lib/store";
import { fail, isAuthed, unauthorized } from "@/lib/auth";

export async function GET(req: Request) {
  if (!isAuthed(req)) return unauthorized();
  try {
    const p = new URL(req.url).searchParams;
    const [cards, tags] = await Promise.all([
      listCards({
        q: p.get("q")?.trim() || undefined,
        tag: p.get("tag") || undefined,
        collectionId: p.get("collection") || undefined,
        starred: p.get("starred") === "1",
      }),
      listTags(),
    ]);
    return Response.json({ cards, tags });
  } catch (e) {
    return fail(e);
  }
}

export async function POST(req: Request) {
  if (!isAuthed(req)) return unauthorized();
  try {
    const b = await req.json();
    if (typeof b.text !== "string" || !b.text.trim()) return fail(new Error("Text is required."), 400);
    const [id] = await addCards([{ text: b.text, tags: b.tags }], { collectionId: b.collectionId ?? null });
    return Response.json({ id });
  } catch (e) {
    return fail(e);
  }
}
