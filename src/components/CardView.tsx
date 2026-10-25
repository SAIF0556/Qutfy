"use client";
import { useState } from "react";
import type { Card } from "@/lib/api";

export default function CardView({
  card,
  onStar,
  onDelete,
  onEdit,
  onTag,
}: {
  card: Card;
  onStar: () => void;
  onDelete: () => void;
  onEdit: (text: string) => void;
  onTag: (tag: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(card.text);
  return (
    <article className="rounded-xl border border-neutral-200 p-4 dark:border-neutral-800">
      {editing ? (
        <>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={4}
            className="w-full rounded-lg border border-neutral-300 bg-transparent p-2 dark:border-neutral-700"
          />
          <div className="mt-2 flex gap-2 text-sm">
            <button
              className="rounded-md bg-indigo-600 px-3 py-1 text-white"
              onClick={() => {
                onEdit(text);
                setEditing(false);
              }}
            >
              Save
            </button>
            <button className="px-3 py-1" onClick={() => { setText(card.text); setEditing(false); }}>
              Cancel
            </button>
          </div>
        </>
      ) : (
        <p className="whitespace-pre-wrap leading-relaxed">{card.text}</p>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-neutral-500">
        {card.tags.map((t) => (
          <button key={t} onClick={() => onTag(t)} className="rounded-full bg-neutral-100 px-2 py-0.5 dark:bg-neutral-800">
            #{t}
          </button>
        ))}
        {card.sourceTitle &&
          (card.sourceUrl ? (
            <a href={card.sourceUrl} target="_blank" rel="noreferrer" className="truncate underline">
              {card.sourceTitle}
            </a>
          ) : (
            <span className="truncate">{card.sourceTitle}</span>
          ))}
        <span className="ml-auto flex gap-3">
          <button onClick={onStar} aria-label="Star">{card.starred ? "★" : "☆"}</button>
          <button onClick={() => setEditing(true)}>Edit</button>
          <button onClick={() => confirm("Delete this card?") && onDelete()}>Delete</button>
        </span>
      </div>
    </article>
  );
}
