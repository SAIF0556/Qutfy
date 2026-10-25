import { childCards } from "@/lib/store";
import { fail, isAuthed, unauthorized } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!isAuthed(req)) return unauthorized();
  try {
    return Response.json({ cards: await childCards((await params).id) });
  } catch (e) {
    return fail(e);
  }
}
