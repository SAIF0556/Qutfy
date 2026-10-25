import { goDeeper } from "@/lib/capture";
import { fail, isAuthed, unauthorized } from "@/lib/auth";

export const maxDuration = 60;

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!isAuthed(req)) return unauthorized();
  try {
    return Response.json({ cards: await goDeeper((await params).id) });
  } catch (e) {
    return fail(e, 422);
  }
}
