import { createHash, timingSafeEqual } from "node:crypto";

export const COOKIE = "ideanest_auth";

function token() {
  return createHash("sha256")
    .update(`ideanest:${process.env.APP_PASSPHRASE ?? ""}`)
    .digest("hex");
}

export function authEnabled() {
  return !!process.env.APP_PASSPHRASE;
}

export function checkPassphrase(p: string) {
  const a = createHash("sha256").update(p).digest();
  const b = createHash("sha256").update(process.env.APP_PASSPHRASE ?? "").digest();
  return timingSafeEqual(a, b);
}

export function sessionToken() {
  return token();
}

export function isAuthed(req: Request) {
  if (!authEnabled()) return true;
  const m = /(?:^|;\s*)ideanest_auth=([^;]+)/.exec(req.headers.get("cookie") || "");
  if (!m) return false;
  const a = Buffer.from(m[1]);
  const b = Buffer.from(token());
  return a.length === b.length && timingSafeEqual(a, b);
}

export function unauthorized() {
  return Response.json({ error: "Unauthorized" }, { status: 401 });
}

export function fail(e: unknown, status = 500) {
  const message = e instanceof Error ? e.message : "Something went wrong.";
  return Response.json({ error: message }, { status });
}
