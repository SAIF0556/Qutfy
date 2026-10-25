"use client";
import { useEffect, useState } from "react";
import { api, apiQueued, Offline, send, type Collection, type Depth } from "@/lib/api";
import DepthPicker, { loadDepth, saveDepth } from "./DepthPicker";

const URL_RE = /^https?:\/\/\S+$/i;

export default function Capture({
  initialUrl,
  onLearn,
  onSaved,
}: {
  initialUrl?: string;
  onLearn: (sourceId: string) => void;
  onSaved: () => void;
}) {
  const [value, setValue] = useState(initialUrl ?? "");
  const [file, setFile] = useState<File | null>(null);
  const [depth, setDepth] = useState<Depth>(loadDepth);
  const [collection, setCollection] = useState("");
  const [collections, setCollections] = useState<Collection[]>([]);
  const [busy, setBusy] = useState(false);
  const [fromClipboard, setFromClipboard] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    api<{ collections: Collection[] }>("/api/collections").then((d) => setCollections(d.collections)).catch(() => {});
  }, []);

  // Browsers only allow clipboard reads from a user gesture (tap/focus), so this runs on focus.
  const pasteLink = async (onlyIfEmpty: boolean) => {
    if (file || (onlyIfEmpty && value.trim())) return;
    try {
      const t = (await navigator.clipboard.readText()).trim();
      if (URL_RE.test(t)) {
        setValue(t);
        setFromClipboard(true);
      } else if (!onlyIfEmpty) setMsg({ ok: false, text: "No link found on the clipboard." });
    } catch {
      if (!onlyIfEmpty) setMsg({ ok: false, text: "Couldn't read the clipboard - allow paste access and try again." });
    }
  };

  const isUrl = URL_RE.test(value.trim());

  const submit = async (deferred: boolean) => {
    setBusy(true);
    setMsg(null);
    try {
      let r: { sourceId: string; title: string; count: number };
      if (file) {
        const fd = new FormData();
        fd.set("file", file);
        fd.set("collectionId", collection);
        fd.set("depth", depth);
        r = await api("/api/capture", { method: "POST", body: fd });
      } else {
        const req = send("POST", { [isUrl ? "url" : "text"]: value.trim(), collectionId: collection, depth, deferred });
        const done = deferred
          ? await apiQueued<typeof r>("/api/capture", req)
          : await api<typeof r>("/api/capture", req);
        if (!done) {
          setValue("");
          setFromClipboard(false);
          setMsg({ ok: true, text: "You're offline - saved on this phone. It will sync to your gallery when you're back online." });
          return;
        }
        r = done;
      }
      setValue("");
      setFile(null);
      setFromClipboard(false);
      if (deferred) {
        setMsg({ ok: true, text: `Saved “${r.title}” to your gallery.` });
        onSaved();
      } else onLearn(r.sourceId);
    } catch (e) {
      setMsg({
        ok: false,
        text: e instanceof Offline ? "You're offline. Tap Save for later - it will sync when you're back online." : (e as Error).message,
      });
    } finally {
      setBusy(false);
    }
  };

  const empty = !file && !value.trim();

  return (
    <div className="flex flex-col gap-4 p-4">
      <div>
        <div className="mb-1 flex items-center justify-between text-sm text-neutral-500">
          <span>Link, text, or PDF</span>
          <button type="button" className="text-indigo-600" onClick={() => pasteLink(false)}>Paste copied link</button>
        </div>
        <textarea
          value={value}
          onChange={(e) => { setValue(e.target.value); setFromClipboard(false); }}
          onFocus={() => pasteLink(true)}
          rows={4}
          placeholder="https://… or paste text"
          disabled={!!file}
          className="w-full rounded-lg border border-neutral-300 bg-transparent p-3 dark:border-neutral-700"
        />
        {fromClipboard && <p className="mt-1 text-xs text-green-600">Pasted the link from your clipboard.</p>}
        <label className="mt-2 block text-sm">
          <span className="text-neutral-500">or PDF: </span>
          <input type="file" accept="application/pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </label>
      </div>

      <div>
        <p className="mb-1 text-sm text-neutral-500">How deep do you want to go?</p>
        <DepthPicker value={depth} onChange={(d) => { setDepth(d); saveDepth(d); }} />
      </div>

      {collections.length > 0 && (
        <select
          value={collection}
          onChange={(e) => setCollection(e.target.value)}
          className="rounded-lg border border-neutral-300 bg-transparent px-3 py-2 dark:border-neutral-700"
        >
          <option value="">No collection</option>
          {collections.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      )}

      <div className="grid grid-cols-2 gap-3">
        <button
          disabled={busy || empty || !!file}
          onClick={() => submit(true)}
          className="rounded-lg border border-neutral-300 py-3 disabled:opacity-40 dark:border-neutral-700"
        >
          Save for later
        </button>
        <button
          disabled={busy || empty}
          onClick={() => submit(false)}
          className="rounded-lg bg-indigo-600 py-3 font-medium text-white disabled:opacity-50"
        >
          {busy ? "Distilling…" : "Learn now"}
        </button>
      </div>
      {busy && <p className="text-xs text-neutral-500">This can take up to a minute for long videos or PDFs.</p>}
      {msg && <p className={`text-sm ${msg.ok ? "text-green-600" : "text-red-500"}`}>{msg.text}</p>}
    </div>
  );
}
