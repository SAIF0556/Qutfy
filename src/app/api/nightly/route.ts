import { nightlyWork } from "@/lib/capture";
import { fail, isAuthed, unauthorized } from "@/lib/auth";

export async function GET(req: Request) {
  if (!isAuthed(req)) return unauthorized();
  try {
    const n = Number(new URL(req.url).searchParams.get("deeper") ?? 0);
    return Response.json(await nightlyWork(Math.min(Math.max(0, n || 0), 200)));
  } catch (e) {
    return fail(e);
  }
}
