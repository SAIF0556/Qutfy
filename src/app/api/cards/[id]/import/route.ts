import { importDeeper } from "@/lib/capture";
import { fail, isAuthed, unauthorized } from "@/lib/auth";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!isAuthed(req)) return unauthorized();
  try {
    const { raw } = await req.json();
    return Response.json(await importDeeper((await params).id, String(raw ?? "")));
  } catch (e) {
    return fail(e, 422);
  }
}
