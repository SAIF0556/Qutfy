"use client";
import { useCallback, useEffect, useState } from "react";
import { api, apiQueued, send, type Card } from "@/lib/api";

export default function Today({ refreshKey }: { refreshKey: number }) {
  const [cards, setCards] = useState<Card[] | null>(null);
  const [totalDue, setTotalDue] = useState(0);
  const [i, setI] = useState(0);
  const [shown, setShown] = useState(false);
  const [err, setErr] = useState("");

  const load = useCallback(async () => {
    try {
      const d = await api<{ cards: Card[]; totalDue: number }>("/api/review");
      setCards(d.cards);
      setTotalDue(d.totalDue);
      setI(0);
      setShown(false);
    } catch (e) {
      setErr((e as Error).message);
    }
  }, []);
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { load(); }, [load, refreshKey]);

  if (err) return <p className="p-4 text-red-500">{err}</p>;
  if (!cards) return <p className="p-4 text-neutral-500">Loading…</p>;
  const card = cards[i];
  if (!card)
    return (
      <div className="p-8 text-center">
        <p className="text-4xl">🎉</p>
        <p className="mt-2 font-medium">{totalDue ? "Session done." : "Nothing due today."}</p>
        <p className="text-sm text-neutral-500">
          {totalDue > cards.length ? "More cards are waiting." : "Capture something new or come back tomorrow."}
        </p>
        {totalDue > cards.length && (
          <button className="mt-4 rounded-lg bg-indigo-600 px-4 py-2 text-white" onClick={load}>
            Keep going
          </button>
        )}
      </div>
    );

  const answer = async (remembered: boolean) => {
    await apiQueued("/api/review", send("POST", { id: card.id, remembered })).catch((e) => setErr(e.message));
    setI(i + 1);
    setShown(false);
  };

  return (
    <div className="flex flex-col gap-4 p-4">
      <p className="text-sm text-neutral-500">
        {i + 1} / {cards.length} · {totalDue} due
      </p>
      <div className="rounded-2xl border border-neutral-200 p-6 dark:border-neutral-800">
        {shown ? (
          <>
            <p className="text-lg leading-relaxed">{card.text}</p>
            {card.sourceTitle && <p className="mt-3 text-xs text-neutral-500">{card.sourceTitle}</p>}
          </>
        ) : (
          <>
            <p className="text-sm text-neutral-500">Recall this idea, then reveal.</p>
            <p className="mt-2 flex flex-wrap gap-2">
              {card.tags.map((t) => (
                <span key={t} className="rounded-full bg-neutral-100 px-2 py-0.5 text-xs dark:bg-neutral-800">#{t}</span>
              ))}
              {card.sourceTitle && <span className="text-sm">{card.sourceTitle}</span>}
            </p>
          </>
        )}
      </div>
      {shown ? (
        <div className="grid grid-cols-2 gap-3">
          <button className="rounded-lg border border-neutral-300 py-3 dark:border-neutral-700" onClick={() => answer(false)}>
            Forgot
          </button>
          <button className="rounded-lg bg-indigo-600 py-3 text-white" onClick={() => answer(true)}>
            Got it
          </button>
        </div>
      ) : (
        <button className="rounded-lg bg-indigo-600 py-3 text-white" onClick={() => setShown(true)}>
          Reveal
        </button>
      )}
    </div>
  );
}
