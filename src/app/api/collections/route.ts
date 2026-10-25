import { createCollection, listCollections } from "@/lib/store";
import { fail, isAuthed, unauthorized } from "@/lib/auth";

export async function GET(req: Request) {
  if (!isAuthed(req)) return unauthorized();
  try {
    return Response.json({ collections: await listCollections() });
  } catch (e) {
    return fail(e);
  }
}

export async function POST(req: Request) {
  if (!isAuthed(req)) return unauthorized();
  try {
    const { name } = await req.json();
    if (typeof name !== "string" || !name.trim()) return fail(new Error("Name is required."), 400);
    return Response.json({ id: await createCollection(name.trim()) });
  } catch (e) {
    return fail(e);
  }
}
