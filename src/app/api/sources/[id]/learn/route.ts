import { learnQueued } from "@/lib/capture";
import { DEPTHS } from "@/lib/llm";
import { fail, isAuthed, unauthorized } from "@/lib/auth";
import type { Depth } from "@/lib/store";

export const maxDuration = 60;

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!isAuthed(req)) return unauthorized();
  try {
    const b = await req.json().catch(() => ({}));
    const depth: Depth = DEPTHS.includes(b.depth) ? b.depth : "standard";
    return Response.json(await learnQueued((await params).id, depth));
  } catch (e) {
    return fail(e, 422);
  }
}
