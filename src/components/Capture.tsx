"use client";
import { useEffect, useState } from "react";
import { api, send, type Collection } from "@/lib/api";

export default function Capture({
  initialUrl,
  onDone,
}: {
  initialUrl?: string;
  onDone: () => void;
}) {
  const [value, setValue] = useState(initialUrl ?? "");
  const [file, setFile] = useState<File | null>(null);
  const [collection, setCollection] = useState("");
  const [collections, setCollections] = useState<Collection[]>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    api<{ collections: Collection[] }>("/api/collections").then((d) => setCollections(d.collections)).catch(() => {});
  }, []);

  const isUrl = /^https?:\/\/\S+$/i.test(value.trim());

  const submit = async () => {
    setBusy(true);
    setMsg(null);
    try {
      let r: { title: string; count: number };
      if (file) {
        const fd = new FormData();
        fd.set("file", file);
        fd.set("collectionId", collection);
        r = await api("/api/capture", { method: "POST", body: fd });
      } else {
        r = await api("/api/capture", send("POST", isUrl ? { url: value.trim(), collectionId: collection } : { text: value, collectionId: collection }));
      }
      setMsg({ ok: true, text: `Saved ${r.count} ideas from “${r.title}”.` });
      setValue("");
      setFile(null);
      onDone();
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-3 p-4">
      <p className="text-sm text-neutral-500">
        Paste an article or YouTube link, paste text, or upload a PDF. It gets distilled into idea cards.
      </p>
      <textarea
        value={value}
        onChange={(e) => setValue(e.target.value)}
        rows={5}
        placeholder="https://… or paste text"
        disabled={!!file}
        className="rounded-lg border border-neutral-300 bg-transparent p-3 dark:border-neutral-700"
      />
      <label className="text-sm">
        <span className="text-neutral-500">or PDF: </span>
        <input type="file" accept="application/pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
      </label>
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
      <button
        disabled={busy || (!file && !value.trim())}
        onClick={submit}
        className="rounded-lg bg-indigo-600 py-3 font-medium text-white disabled:opacity-50"
      >
        {busy ? "Distilling… (can take up to a minute)" : "Extract ideas"}
      </button>
      {msg && <p className={`text-sm ${msg.ok ? "text-green-600" : "text-red-500"}`}>{msg.text}</p>}
    </div>
  );
}
