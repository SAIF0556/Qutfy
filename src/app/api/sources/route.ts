import { listSources } from "@/lib/store";
import { fail, isAuthed, unauthorized } from "@/lib/auth";

export async function GET(req: Request) {
  if (!isAuthed(req)) return unauthorized();
  try {
    return Response.json({ sources: await listSources() });
  } catch (e) {
    return fail(e);
  }
}
