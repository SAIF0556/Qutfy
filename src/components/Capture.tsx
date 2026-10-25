"use client";
import { useEffect, useState } from "react";
import { api, apiQueued, Dropped, Offline, send, Unauthorized, type Collection, type Depth } from "@/lib/api";

type Captured = { sourceId: string; title: string; count: number };
import DepthPicker, { loadDepth, saveDepth } from "./DepthPicker";

const URL_RE = /^https?:\/\/\S+$/i;

function Spinner({ light }: { light?: boolean }) {
  return (
    <span
      aria-hidden
      className={`inline-block h-4 w-4 animate-spin rounded-full border-2 border-t-transparent ${light ? "border-white" : "border-indigo-600"}`}
    />
  );
}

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
  const [reading, setReading] = useState(false);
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

  // PDFs are read here in the browser and only their text is sent: no upload size limit, and the
  // server's LLM only needs to support text.
  const pdfText = async (f: File) => {
    const { extractText, getDocumentProxy } = await import("unpdf");
    const pdf = await getDocumentProxy(new Uint8Array(await f.arrayBuffer()));
    const { text } = await extractText(pdf, { mergePages: true });
    const body = text.trim().slice(0, 60_000);
    if (body.length < 100) throw new Error("Couldn't read text from that PDF (it may be a scan).");
    return body;
  };

  const post = async (deferred: boolean) => {
    if (file) {
      setReading(true);
      let text: string;
      try {
        text = await pdfText(file);
      } finally {
        setReading(false);
      }
      return api<Captured>("/api/capture", send("POST", { text, title: file.name, kind: "pdf", collectionId: collection, depth, deferred }));
    }
    return api<Captured>("/api/capture", send("POST", { [isUrl ? "url" : "text"]: value.trim(), collectionId: collection, depth, deferred }));
  };

  const reset = () => {
    setValue("");
    setFile(null);
    setFromClipboard(false);
  };

  // Always save first (a quick request), then build: by the laptop if it's on, else by the server's LLM.
  // Building runs as its own request and we watch the item's status, so a dropped phone connection
  // can't lose the work - at worst the item waits in the Gallery.
  const learnNow = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const laptop = await api<{ laptop: boolean }>("/api/laptop").then((d) => d.laptop, () => false);
      const r = await post(true);
      reset();
      setMsg({ ok: true, text: laptop ? "Your laptop is writing the cards…" : "Writing the cards…" });
      const st: { failure: Error | null } = { failure: null };
      if (!laptop)
        api(`/api/sources/${r.sourceId}/learn`, send("POST", { depth })).catch((e) => {
          if (e instanceof Unauthorized) st.failure = e;
          else if (!(e instanceof Dropped) && !(e instanceof Offline)) st.failure = e;
        });
      for (const deadline = Date.now() + (laptop ? 240_000 : 120_000); Date.now() < deadline && !st.failure; ) {
        await new Promise((res) => setTimeout(res, 3000));
        const d = await api<{ source: { status: string } }>(`/api/sources/${r.sourceId}`).catch(() => null);
        if (d?.source.status === "ready") return onLearn(r.sourceId);
      }
      if (st.failure instanceof Unauthorized) throw st.failure;
      setMsg({
        ok: true,
        text: st.failure
          ? `Couldn't build it right now (${st.failure.message}). It's saved in your Gallery and will be built later.`
          : "Still being written - it's saved in your Gallery and will be ready shortly.",
      });
      onSaved();
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Offline ? "You're offline. Tap Save for later - it will sync when you're back online." : (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const saveForLater = async () => {
    setBusy(true);
    setMsg(null);
    try {
      let r: Captured | null;
      if (file) r = await post(true);
      else r = await apiQueued<Captured>("/api/capture", send("POST", { [isUrl ? "url" : "text"]: value.trim(), collectionId: collection, depth, deferred: true }));
      reset();
      if (!r) setMsg({ ok: true, text: "You're offline - saved on this phone. It will sync to your gallery when you're back online." });
      else {
        setMsg({ ok: true, text: `Saved “${r.title}” to your gallery.` });
        onSaved();
      }
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Offline ? "You're offline - PDFs can't be saved until you're back online." : (e as Error).message });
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
          disabled={busy || empty}
          onClick={saveForLater}
          className="rounded-lg border border-neutral-300 py-3 disabled:opacity-40 dark:border-neutral-700"
        >
          Save for later
        </button>
        <button
          disabled={busy || empty}
          onClick={learnNow}
          className="rounded-lg bg-indigo-600 py-3 font-medium text-white disabled:opacity-50"
        >
          {busy ? <span className="inline-flex items-center justify-center gap-2"><Spinner light />Working…</span> : "Learn now"}
        </button>
      </div>
      {busy && (
        <p className="flex items-center gap-2 text-xs text-neutral-500">
          <Spinner /> {reading ? `Reading ${file?.name ?? "the PDF"}…` : "This can take up to a minute for long videos or PDFs."}
        </p>
      )}
      {msg && <p className={`text-sm ${msg.ok ? "text-green-600" : "text-red-500"}`}>{msg.text}</p>}
    </div>
  );
}
