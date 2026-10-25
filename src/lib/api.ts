import type { Card, Collection, Depth, Source } from "./store";

import { enqueue } from "./outbox";

export class Unauthorized extends Error {}
export class Dropped extends Error {}
export class Offline extends Error {
  constructor() {
    super("You're offline.");
  }
}

/** navigator.onLine can lie, so "offline" means our own server really can't be reached. */
export async function reachable(): Promise<boolean> {
  try {
    await fetch("/api/session", { cache: "no-store", signal: AbortSignal.timeout(4000) });
    return true;
  } catch {
    return false;
  }
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, init);
  } catch {
    if (await reachable()) throw new Dropped("The connection dropped while this was running.");
    throw new Offline();
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) throw new Unauthorized();
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data as T;
}

/** Like api(), but if offline the change is saved and replayed later; resolves null in that case. */
export async function apiQueued<T>(path: string, init: JsonInit): Promise<T | null> {
  try {
    return await api<T>(path, init);
  } catch (e) {
    if (!(e instanceof Offline)) throw e;
    enqueue({ path, method: init.method ?? "POST", body: init.body });
    return null;
  }
}

export type JsonInit = RequestInit & { body?: string };

export const send = (method: string, body: unknown): JsonInit => ({
  method,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

export type { Card, Collection, Depth, Source };
