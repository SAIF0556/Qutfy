import { capture } from "@/lib/capture";
import { fail, isAuthed, unauthorized } from "@/lib/auth";

export const maxDuration = 60;

export async function POST(req: Request) {
  if (!isAuthed(req)) return unauthorized();
  try {
    const type = req.headers.get("content-type") || "";
    if (type.includes("multipart/form-data")) {
      const form = await req.formData();
      const f = form.get("file");
      const collectionId = (form.get("collectionId") as string) || null;
      if (!(f instanceof File)) return fail(new Error("No file uploaded."), 400);
      const bytes = Buffer.from(await f.arrayBuffer());
      return Response.json(await capture({ file: { name: f.name, bytes }, collectionId }));
    }
    const body = await req.json();
    return Response.json(
      await capture({ url: body.url, text: body.text, collectionId: body.collectionId || null }),
    );
  } catch (e) {
    return fail(e, 422);
  }
}
