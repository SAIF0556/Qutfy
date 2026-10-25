import { COOKIE, authEnabled, checkPassphrase, fail, sessionToken } from "@/lib/auth";

export async function POST(req: Request) {
  try {
    const { passphrase } = await req.json();
    if (authEnabled() && !checkPassphrase(String(passphrase ?? "")))
      return Response.json({ error: "Wrong passphrase" }, { status: 401 });
    const res = Response.json({ ok: true });
    res.headers.append(
      "set-cookie",
      `${COOKIE}=${sessionToken()}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000${
        process.env.NODE_ENV === "production" ? "; Secure" : ""
      }`,
    );
    return res;
  } catch (e) {
    return fail(e, 400);
  }
}
