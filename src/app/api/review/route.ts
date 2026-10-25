import { dueCards, reviewCard } from "@/lib/store";
import { fail, isAuthed, unauthorized } from "@/lib/auth";

export async function GET(req: Request) {
  if (!isAuthed(req)) return unauthorized();
  try {
    return Response.json(await dueCards(10));
  } catch (e) {
    return fail(e);
  }
}

export async function POST(req: Request) {
  if (!isAuthed(req)) return unauthorized();
  try {
    const { id, remembered } = await req.json();
    const ok = await reviewCard(String(id), !!remembered);
    return ok ? Response.json({ ok: true }) : fail(new Error("Card not found."), 404);
  } catch (e) {
    return fail(e);
  }
}
