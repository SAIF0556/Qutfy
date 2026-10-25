"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api, apiQueued, Offline, send, type Card, type Source } from "@/lib/api";

type Level = { parentId: string | null; ids: string[]; index: number };

export default function Learn({ sourceId, onExit }: { sourceId: string; onExit: () => void }) {
  const [source, setSource] = useState<Source | null>(null);
  const [cards, setCards] = useState<Card[]>([]);
  const [levels, setLevels] = useState<Level[]>([]);
  const [atEnd, setAtEnd] = useState(false);
  const [mapOpen, setMapOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const byId = useMemo(() => new Map(cards.map((c) => [c.id, c])), [cards]);
  const kids = useCallback(
    (parentId: string | null) => cards.filter((c) => c.parentId === parentId),
    [cards],
  );

  useEffect(() => {
    api<{ source: Source; cards: Card[] }>(`/api/sources/${sourceId}`)
      .then((d) => {
        api(`/api/sources/${sourceId}`, send("PATCH", { opened: true })).catch(() => {});
        setSource(d.source);
        setCards(d.cards);
        const roots = d.cards.filter((c) => !c.parentId);
        setLevels([
          { parentId: null, ids: roots.map((c) => c.id), index: Math.min(d.source.resumeIndex, Math.max(0, roots.length - 1)) },
        ]);
      })
      .catch((e) => setErr(e.message));
  }, [sourceId]);

  const level = levels[levels.length - 1];
  const card = level ? byId.get(level.ids[level.index]) : undefined;
  const roots = cards.filter((c) => !c.parentId);
  const learnedCount = roots.filter((c) => c.learned).length;

  const setIndex = (index: number) => {
    setAtEnd(false);
    setLevels((ls) => ls.map((l, i) => (i === ls.length - 1 ? { ...l, index } : l)));
    if (levels.length === 1) apiQueued(`/api/sources/${sourceId}`, send("PATCH", { resumeIndex: index })).catch(() => {});
  };

  const next = () => {
    if (!card || !level) return;
    if (!card.learned) {
      setCards((cs) => cs.map((c) => (c.id === card.id ? { ...c, learned: true } : c)));
      apiQueued(`/api/cards/${card.id}`, send("PATCH", { learned: true })).catch(() => {});
    }
    if (level.index < level.ids.length - 1) setIndex(level.index + 1);
    else setAtEnd(true);
  };

  const goDeep = async () => {
    if (!card) return;
    setErr("");
    let children = kids(card.id);
    if (!children.length) {
      setBusy(true);
      try {
        let d = await api<{ cards: Card[]; pending: boolean }>(`/api/cards/${card.id}/deeper`, { method: "POST" });
        if (d.pending) {
          // Claude Code on the laptop writes the branch; wait for it while the laptop is on.
          const laptop = await api<{ laptop: boolean }>("/api/laptop").then((x) => x.laptop, () => false);
          if (!laptop) {
            setErr("Your laptop is off. Go Deep is requested - Claude will build it next time `npm run watch` runs, then it opens instantly.");
            setBusy(false);
            return;
          }
          for (let tries = 0; !d.cards.length && tries < 140; tries++) {
            await new Promise((r) => setTimeout(r, 3000));
            d = { ...d, cards: (await api<{ cards: Card[] }>(`/api/cards/${card.id}/children`).catch(() => ({ cards: [] as Card[] }))).cards };
          }
          if (!d.cards.length) {
            setErr("Still being written - try Go Deep again in a minute.");
            setBusy(false);
            return;
          }
        }
        children = d.cards;
        setCards((cs) => [...cs, ...d.cards]);
      } catch (e) {
        setErr(e instanceof Offline ? "Go Deep needs an internet connection." : (e as Error).message);
        setBusy(false);
        return;
      }
      setBusy(false);
    }
    setAtEnd(false);
    setLevels((ls) => [...ls, { parentId: card.id, ids: children.map((c) => c.id), index: 0 }]);
  };

  const up = () => { setAtEnd(false); setLevels((ls) => ls.slice(0, -1)); };
  const toMain = () => { setAtEnd(false); setLevels((ls) => ls.slice(0, 1)); };

  const jumpTo = (id: string) => {
    const chain: Card[] = [];
    for (let c = byId.get(id); c; c = c.parentId ? byId.get(c.parentId) : undefined) chain.unshift(c);
    setLevels(
      chain.map((c) => {
        const sibs = kids(c.parentId);
        return { parentId: c.parentId, ids: sibs.map((s) => s.id), index: sibs.findIndex((s) => s.id === c.id) };
      }),
    );
    setAtEnd(false);
    setMapOpen(false);
  };

  if (err && !source) return <div className="p-4"><button onClick={onExit}>← Back</button><p className="mt-4 text-red-500">{err}</p></div>;
  if (!source || !level) return <p className="p-4 text-neutral-500">Loading…</p>;

  const inBranch = levels.length > 1;
  const parent = inBranch ? byId.get(level.parentId!) : null;

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-xl flex-col">
      <header className="flex items-center gap-3 px-4 pt-4">
        <button onClick={onExit} className="text-indigo-600">← Gallery</button>
        <p className="min-w-0 flex-1 truncate text-center text-sm font-medium">{source.title}</p>
        <button onClick={() => setMapOpen(!mapOpen)} className="text-indigo-600">{mapOpen ? "Close" : "Map"}</button>
      </header>

      <div className="mx-4 mt-3 h-1.5 overflow-hidden rounded-full bg-neutral-200 dark:bg-neutral-800">
        <div className="h-full bg-indigo-600" style={{ width: `${roots.length ? (learnedCount / roots.length) * 100 : 0}%` }} />
      </div>

      {mapOpen ? (
        <ul className="flex flex-col gap-1 p-4 text-sm">
          <TreeNodes parentId={null} depth={0} kids={kids} current={card?.id} onPick={jumpTo} />
        </ul>
      ) : (
        <main className="flex flex-1 flex-col gap-4 p-4">
          {inBranch && (
            <div className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900 dark:bg-emerald-950 dark:text-emerald-100">
              <p className="font-medium">🌱 Going deeper{levels.length > 2 ? ` · level ${levels.length - 1}` : ""}</p>
              <p className="mt-0.5 line-clamp-2 opacity-80">{parent?.text}</p>
            </div>
          )}

          {atEnd ? (
            <div className="rounded-2xl border border-neutral-200 p-8 text-center dark:border-neutral-800">
              <p className="text-4xl">{inBranch ? "🌿" : "🎉"}</p>
              <p className="mt-2 font-medium">{inBranch ? "End of this deep dive" : "You've finished this one"}</p>
              <p className="text-sm text-neutral-500">
                {inBranch ? "Head back to where you left off." : "Your cards will come back for review over the next days."}
              </p>
              <div className="mt-4 flex flex-col gap-2">
                {inBranch ? (
                  <>
                    <button onClick={up} className="rounded-lg bg-indigo-600 py-3 text-white">Back to {levels.length === 2 ? "main path" : "previous level"}</button>
                    {levels.length > 2 && <button onClick={toMain} className="rounded-lg border border-neutral-300 py-3 dark:border-neutral-700">Back to main path</button>}
                  </>
                ) : (
                  <button onClick={onExit} className="rounded-lg bg-indigo-600 py-3 text-white">Back to gallery</button>
                )}
                <button onClick={() => setIndex(0)} className="py-2 text-sm text-neutral-500">Start this level again</button>
              </div>
            </div>
          ) : card ? (
            <>
              <p className="text-sm text-neutral-500">
                {inBranch ? "Deeper" : "Idea"} {level.index + 1} of {level.ids.length}
              </p>
              <div className="rounded-2xl border border-neutral-200 p-6 dark:border-neutral-800">
                <p className="text-lg leading-relaxed">{card.text}</p>
                <p className="mt-3 flex flex-wrap gap-2">
                  {card.tags.map((t) => (
                    <span key={t} className="rounded-full bg-neutral-100 px-2 py-0.5 text-xs text-neutral-500 dark:bg-neutral-800">#{t}</span>
                  ))}
                </p>
              </div>
              {err && <p className="text-sm text-red-500">{err}</p>}
              <button
                onClick={goDeep}
                disabled={busy}
                className="rounded-lg border border-emerald-600 py-3 font-medium text-emerald-700 disabled:opacity-50 dark:text-emerald-400"
              >
                {busy ? "Digging deeper…" : `🌱 Go Deep${kids(card.id).length ? ` (${kids(card.id).length})` : ""}`}
              </button>
              <div className="grid grid-cols-[1fr_2fr] gap-3">
                <button
                  onClick={() => setIndex(level.index - 1)}
                  disabled={level.index === 0}
                  className="rounded-lg border border-neutral-300 py-3 disabled:opacity-30 dark:border-neutral-700"
                >
                  Previous
                </button>
                <button onClick={next} className="rounded-lg bg-indigo-600 py-3 font-medium text-white">
                  {level.index === level.ids.length - 1 ? "Finish" : "Next"}
                </button>
              </div>
              {inBranch && (
                <div className="flex justify-between text-sm text-indigo-600">
                  <button onClick={up}>↑ Up a level</button>
                  <button onClick={toMain}>Back to main path</button>
                </div>
              )}
            </>
          ) : (
            <p className="py-8 text-center text-neutral-500">No cards in this source.</p>
          )}
        </main>
      )}
    </div>
  );
}

function TreeNodes({
  parentId,
  depth,
  kids,
  current,
  onPick,
}: {
  parentId: string | null;
  depth: number;
  kids: (p: string | null) => Card[];
  current?: string;
  onPick: (id: string) => void;
}) {
  return (
    <>
      {kids(parentId).map((c) => (
        <li key={c.id}>
          <button
            onClick={() => onPick(c.id)}
            style={{ marginLeft: depth * 16 }}
            className={`flex w-[calc(100%-var(--ml,0px))] gap-2 rounded-lg px-2 py-1.5 text-left ${
              c.id === current ? "bg-indigo-50 dark:bg-indigo-950" : ""
            }`}
          >
            <span>{c.learned ? "✅" : depth ? "🌱" : "○"}</span>
            <span className="line-clamp-2">{c.text}</span>
          </button>
          <ul><TreeNodes parentId={c.id} depth={depth + 1} kids={kids} current={current} onPick={onPick} /></ul>
        </li>
      ))}
    </>
  );
}
