import { getKv, setKv } from "@/lib/store";
import { fail, isAuthed, unauthorized } from "@/lib/auth";

export const dynamic = "force-dynamic";

/** The laptop watcher pings every ~15s; it counts as "on" for a minute after the last ping. */
const FRESH_MS = 60_000;

export async function GET(req: Request) {
  if (!isAuthed(req)) return unauthorized();
  try {
    const last = Number((await getKv("laptop_seen")) || 0);
    return Response.json({ laptop: Date.now() - last < FRESH_MS });
  } catch (e) {
    return fail(e);
  }
}

export async function POST(req: Request) {
  if (!isAuthed(req)) return unauthorized();
  try {
    await setKv("laptop_seen", String(Date.now()));
    return Response.json({ ok: true });
  } catch (e) {
    return fail(e);
  }
}
