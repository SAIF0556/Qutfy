"use client";
import { useCallback, useEffect, useState } from "react";
import { api, send, type Depth, type Source } from "@/lib/api";
import DepthPicker, { loadDepth } from "./DepthPicker";

const ICON: Record<string, string> = { youtube: "▶️", article: "📰", pdf: "📕", text: "📝" };

export default function Gallery({
  refreshKey,
  onOpen,
}: {
  refreshKey: number;
  onOpen: (id: string) => void;
}) {
  const [sources, setSources] = useState<Source[] | null>(null);
  const [err, setErr] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [depth, setDepth] = useState<Depth>(loadDepth);

  const load = useCallback(() => {
    api<{ sources: Source[] }>("/api/sources")
      .then((d) => {
        setSources(d.sources);
        setErr("");
        // warm the offline cache with every ready source (the service worker stores the responses)
        if (navigator.onLine)
          d.sources.filter((s) => s.status === "ready").slice(0, 20).forEach((s) => fetch(`/api/sources/${s.id}`).catch(() => {}));
      })
      .catch((e) => setErr(e.message));
  }, []);
  useEffect(() => { load(); }, [load, refreshKey]);

  const start = async (s: Source) => {
    setBusyId(s.id);
    setErr("");
    try {
      await api(`/api/sources/${s.id}/learn`, send("POST", { depth }));
      onOpen(s.id);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  if (!sources) return <p className="p-4 text-neutral-500">{err || "Loading…"}</p>;
  const queued = sources.filter((s) => s.status === "queued");

  return (
    <div className="flex flex-col gap-3 p-4">
      {err && <p className="text-sm text-red-500">{err}</p>}
      {sources.length === 0 && (
        <p className="py-8 text-center text-neutral-500">
          Your gallery is empty. Capture a video, article or PDF to start.
        </p>
      )}
      {queued.length > 0 && (
        <div>
          <p className="mb-1 text-sm text-neutral-500">Depth for the “Start learning” buttons below</p>
          <DepthPicker value={depth} onChange={setDepth} />
        </div>
      )}
      {sources.map((s) => {
        const pct = s.total ? Math.round((s.learned / s.total) * 100) : 0;
        const finished = s.status === "ready" && s.total > 0 && s.learned >= s.total;
        return (
          <div key={s.id} className="rounded-xl border border-neutral-200 p-4 dark:border-neutral-800">
            <div className="flex items-start gap-3">
              <span className="text-2xl">{ICON[s.kind] ?? "📄"}</span>
              <div className="min-w-0 flex-1">
                <p className="font-medium leading-snug">{s.title}</p>
                <p className="text-xs text-neutral-500">
                  {s.kind}
                  {s.depth && ` · ${s.depth}`}
                  {s.status === "queued" ? " · not started" : ` · ${s.total} ideas${s.deep ? ` + ${s.deep} deeper` : ""}`}
                </p>
              </div>
              <button
                aria-label="Delete"
                className="text-neutral-400"
                onClick={async () => {
                  if (!confirm(`Delete “${s.title}” and all its cards?`)) return;
                  await api(`/api/sources/${s.id}`, { method: "DELETE" }).catch((e) => setErr(e.message));
                  load();
                }}
              >
                ✕
              </button>
            </div>
            {s.status === "ready" && (
              <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-neutral-200 dark:bg-neutral-800">
                <div className="h-full bg-indigo-600" style={{ width: `${pct}%` }} />
              </div>
            )}
            <div className="mt-3 flex items-center justify-between text-sm">
              <span className="text-neutral-500">
                {s.status === "ready" ? `${s.learned}/${s.total} learned` : `Queued · ${s.url ?? "pasted text"}`}
              </span>
              {s.status === "queued" ? (
                <button
                  disabled={busyId === s.id}
                  onClick={() => start(s)}
                  className="rounded-lg bg-indigo-600 px-4 py-1.5 text-white disabled:opacity-50"
                >
                  {busyId === s.id ? "Distilling…" : "Start learning"}
                </button>
              ) : (
                <button onClick={() => onOpen(s.id)} className="rounded-lg bg-indigo-600 px-4 py-1.5 text-white">
                  {finished ? "Revisit" : s.learned > 0 ? "Resume" : "Start"}
                </button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
