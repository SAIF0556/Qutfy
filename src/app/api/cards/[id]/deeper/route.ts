import { requestDeeper } from "@/lib/capture";
import { fail, isAuthed, unauthorized } from "@/lib/auth";

/** Claude-only: records the request; the laptop watcher builds the branch. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!isAuthed(req)) return unauthorized();
  try {
    return Response.json(await requestDeeper((await params).id));
  } catch (e) {
    return fail(e, 422);
  }
}
