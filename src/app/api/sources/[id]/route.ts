import { deleteSource, getSource, sourceCards, updateSource } from "@/lib/store";
import { fail, isAuthed, unauthorized } from "@/lib/auth";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, { params }: Ctx) {
  if (!isAuthed(req)) return unauthorized();
  try {
    const { id } = await params;
    const found = await getSource(id);
    if (!found) return fail(new Error("Source not found."), 404);
    await updateSource(id, { opened: true });
    return Response.json({ source: found.source, cards: await sourceCards(id) });
  } catch (e) {
    return fail(e);
  }
}

export async function PATCH(req: Request, { params }: Ctx) {
  if (!isAuthed(req)) return unauthorized();
  try {
    const { id } = await params;
    const b = await req.json();
    await updateSource(id, { resumeIndex: b.resumeIndex, title: b.title });
    return Response.json({ ok: true });
  } catch (e) {
    return fail(e);
  }
}

export async function DELETE(req: Request, { params }: Ctx) {
  if (!isAuthed(req)) return unauthorized();
  try {
    await deleteSource((await params).id);
    return Response.json({ ok: true });
  } catch (e) {
    return fail(e);
  }
}
