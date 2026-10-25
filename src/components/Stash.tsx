"use client";
import { useCallback, useEffect, useState } from "react";
import { api, send, type Card, type Collection } from "@/lib/api";
import CardView from "./CardView";

export default function Stash({ refreshKey }: { refreshKey: number }) {
  const [cards, setCards] = useState<Card[]>([]);
  const [tags, setTags] = useState<{ tag: string; count: number }[]>([]);
  const [collections, setCollections] = useState<Collection[]>([]);
  const [q, setQ] = useState("");
  const [tag, setTag] = useState("");
  const [collection, setCollection] = useState("");
  const [starred, setStarred] = useState(false);
  const [err, setErr] = useState("");

  const load = useCallback(async () => {
    const p = new URLSearchParams();
    if (q) p.set("q", q);
    if (tag) p.set("tag", tag);
    if (collection) p.set("collection", collection);
    if (starred) p.set("starred", "1");
    try {
      const [c, col] = await Promise.all([
        api<{ cards: Card[]; tags: { tag: string; count: number }[] }>(`/api/cards?${p}`),
        api<{ collections: Collection[] }>("/api/collections"),
      ]);
      setCards(c.cards);
      setTags(c.tags);
      setCollections(col.collections);
      setErr("");
    } catch (e) {
      setErr((e as Error).message);
    }
  }, [q, tag, collection, starred]);

  useEffect(() => {
    const t = setTimeout(load, 200);
    return () => clearTimeout(t);
  }, [load, refreshKey]);

  const patch = async (id: string, body: object) => {
    await api(`/api/cards/${id}`, send("PATCH", body)).catch((e) => setErr(e.message));
    load();
  };

  return (
    <div className="flex flex-col gap-3 p-4">
      <input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Search your stash…"
        className="rounded-lg border border-neutral-300 bg-transparent px-3 py-2 dark:border-neutral-700"
      />
      <div className="flex flex-wrap gap-2 text-sm">
        <Chip active={starred} onClick={() => setStarred(!starred)}>★ Starred</Chip>
        {collections.map((c) => (
          <Chip key={c.id} active={collection === c.id} onClick={() => setCollection(collection === c.id ? "" : c.id)}>
            {c.name} ({c.count})
          </Chip>
        ))}
        <Chip onClick={async () => {
          const name = prompt("New collection name");
          if (name?.trim()) { await api("/api/collections", send("POST", { name })).catch((e) => setErr(e.message)); load(); }
        }}>+ Collection</Chip>
        {collection && (
          <Chip onClick={async () => {
            if (confirm("Delete this collection? Cards are kept.")) {
              await api(`/api/collections/${collection}`, { method: "DELETE" }).catch((e) => setErr(e.message));
              setCollection(""); load();
            }
          }}>Delete collection</Chip>
        )}
      </div>
      <div className="flex gap-2 overflow-x-auto pb-1 text-xs">
        {tags.slice(0, 20).map((t) => (
          <Chip key={t.tag} active={tag === t.tag} onClick={() => setTag(tag === t.tag ? "" : t.tag)}>
            #{t.tag} {t.count}
          </Chip>
        ))}
      </div>
      {err && <p className="text-sm text-red-500">{err}</p>}
      {cards.length === 0 && <p className="py-8 text-center text-neutral-500">No cards yet. Capture something first.</p>}
      {cards.map((c) => (
        <div key={c.id} className="flex flex-col gap-1">
          <CardView
            card={c}
            onStar={() => patch(c.id, { starred: !c.starred })}
            onEdit={(text) => patch(c.id, { text })}
            onTag={setTag}
            onDelete={async () => { await api(`/api/cards/${c.id}`, { method: "DELETE" }).catch((e) => setErr(e.message)); load(); }}
          />
          {collections.length > 0 && (
            <select
              value={c.collectionId ?? ""}
              onChange={(e) => patch(c.id, { collectionId: e.target.value || null })}
              className="self-start rounded-md bg-transparent text-xs text-neutral-500"
            >
              <option value="">No collection</option>
              {collections.map((col) => <option key={col.id} value={col.id}>{col.name}</option>)}
            </select>
          )}
        </div>
      ))}
    </div>
  );
}

function Chip({ children, active, onClick }: { children: React.ReactNode; active?: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className={`shrink-0 rounded-full border px-3 py-1 ${
        active ? "border-indigo-600 bg-indigo-600 text-white" : "border-neutral-300 dark:border-neutral-700"
      }`}
    >
      {children}
    </button>
  );
}
