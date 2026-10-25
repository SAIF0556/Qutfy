import { deleteCollection } from "@/lib/store";
import { fail, isAuthed, unauthorized } from "@/lib/auth";

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!isAuthed(req)) return unauthorized();
  try {
    await deleteCollection((await params).id);
    return Response.json({ ok: true });
  } catch (e) {
    return fail(e);
  }
}
