import { capture } from "@/lib/capture";
import { DEPTHS } from "@/lib/llm";
import { fail, isAuthed, unauthorized } from "@/lib/auth";
import type { Depth } from "@/lib/store";

export const maxDuration = 60;

const depthOf = (v: unknown): Depth => (DEPTHS.includes(v as Depth) ? (v as Depth) : "standard");

export async function POST(req: Request) {
  if (!isAuthed(req)) return unauthorized();
  try {
    const type = req.headers.get("content-type") || "";
    if (type.includes("multipart/form-data")) {
      const form = await req.formData();
      const f = form.get("file");
      if (!(f instanceof File)) return fail(new Error("No file uploaded."), 400);
      const bytes = Buffer.from(await f.arrayBuffer());
      return Response.json(
        await capture({
          file: { name: f.name, bytes },
          collectionId: (form.get("collectionId") as string) || null,
          depth: depthOf(form.get("depth")),
          deferred: form.get("deferred") === "1",
        }),
      );
    }
    const b = await req.json();
    return Response.json(
      await capture({
        url: b.url,
        text: b.text,
        title: typeof b.title === "string" ? b.title : undefined,
        kind: b.kind === "pdf" ? "pdf" : undefined,
        collectionId: b.collectionId || null,
        depth: depthOf(b.depth),
        deferred: !!b.deferred,
      }),
    );
  } catch (e) {
    return fail(e, 422);
  }
}
