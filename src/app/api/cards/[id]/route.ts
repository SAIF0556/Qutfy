import { deleteCard, updateCard } from "@/lib/store";
import { fail, isAuthed, unauthorized } from "@/lib/auth";

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!isAuthed(req)) return unauthorized();
  try {
    const { id } = await params;
    await updateCard(id, await req.json());
    return Response.json({ ok: true });
  } catch (e) {
    return fail(e);
  }
}

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!isAuthed(req)) return unauthorized();
  try {
    const { id } = await params;
    await deleteCard(id);
    return Response.json({ ok: true });
  } catch (e) {
    return fail(e);
  }
}
