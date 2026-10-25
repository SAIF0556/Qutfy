"use client";
import { useSyncExternalStore } from "react";

type Item = { path: string; method: string; body?: string; tries?: number };

const KEY = "ideanest_outbox";
const EVENT = "outbox";

function read(): Item[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) || "[]");
  } catch {
    return [];
  }
}
function write(items: Item[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(items));
  } catch {}
}

export const pendingCount = () => read().length;

export function enqueue(item: Item) {
  write([...read(), item]);
  window.dispatchEvent(new Event(EVENT));
}

let flushing = false;

/** Replays changes made offline, oldest first. Stops at the first network failure. */
export async function flush() {
  if (flushing || !read().length) return;
  flushing = true;
  try {
    for (;;) {
      const [it] = read();
      if (!it) break;
      let res: Response;
      try {
        res = await fetch(it.path, {
          method: it.method,
          headers: { "content-type": "application/json" },
          body: it.body,
        });
      } catch {
        break;
      }
      if (res.status === 401) break;
      if (res.status >= 500 && (it.tries ?? 0) < 4) {
        write([{ ...it, tries: (it.tries ?? 0) + 1 }, ...read().slice(1)]);
        break;
      }
      write(read().slice(1));
      window.dispatchEvent(new Event(EVENT));
    }
  } finally {
    flushing = false;
    window.dispatchEvent(new Event(EVENT));
  }
}

let isOnline = true;
const PROBE = "reachability";

async function probe() {
  let ok = true;
  try {
    await fetch("/api/session", { cache: "no-store", signal: AbortSignal.timeout(4000) });
  } catch {
    ok = false;
  }
  if (ok !== isOnline) {
    isOnline = ok;
    window.dispatchEvent(new Event(PROBE));
  }
}

function subscribe(cb: () => void) {
  const evs = ["online", "offline", EVENT, PROBE];
  for (const ev of evs) window.addEventListener(ev, cb);
  const onNet = () => void probe();
  window.addEventListener("online", onNet);
  window.addEventListener("offline", onNet);
  const t = setInterval(onNet, 20_000);
  onNet();
  return () => {
    for (const ev of evs) window.removeEventListener(ev, cb);
    window.removeEventListener("online", onNet);
    window.removeEventListener("offline", onNet);
    clearInterval(t);
  };
}

export function useConnection() {
  const online = useSyncExternalStore(subscribe, () => isOnline, () => true);
  const pending = useSyncExternalStore(subscribe, pendingCount, () => 0);
  return { online, pending };
}
