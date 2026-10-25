"use client";
import { useCallback, useEffect, useState } from "react";
import { api, Unauthorized } from "@/lib/api";
import Login from "./Login";
import Today from "./Today";
import Stash from "./Stash";
import Capture from "./Capture";
import Gallery from "./Gallery";
import Learn from "./Learn";
import { flush, useConnection } from "@/lib/outbox";

type Tab = "today" | "gallery" | "stash" | "capture";
const TABS: { id: Tab; label: string; icon: string }[] = [
  { id: "today", label: "Today", icon: "☀️" },
  { id: "gallery", label: "Gallery", icon: "🖼️" },
  { id: "stash", label: "Stash", icon: "📚" },
  { id: "capture", label: "Capture", icon: "＋" },
];

export default function App({ initialUrl }: { initialUrl?: string }) {
  const [authed, setAuthed] = useState<boolean | null>(null);
  const [tab, setTab] = useState<Tab>(initialUrl ? "capture" : "today");
  const [refreshKey, setRefreshKey] = useState(0);
  const [learningId, setLearningId] = useState<string | null>(null);

  const { online, pending } = useConnection();

  const check = useCallback(() => {
    api<{ authed: boolean }>("/api/session")
      .then((d) => setAuthed(d.authed))
      .catch((e) => setAuthed(e instanceof Unauthorized ? false : false));
  }, []);
  useEffect(() => { check(); }, [check]);

  useEffect(() => {
    if (!authed) return;
    const sync = () => flush().then(() => setRefreshKey((k) => k + 1));
    sync();
    window.addEventListener("online", sync);
    return () => window.removeEventListener("online", sync);
  }, [authed]);

  if (authed === null) return <p className="m-auto text-neutral-500">Loading…</p>;
  if (!authed) return <Login onDone={check} />;

  if (learningId)
    return (
      <Learn
        sourceId={learningId}
        onExit={() => { setLearningId(null); setTab("gallery"); setRefreshKey((k) => k + 1); }}
      />
    );

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-xl flex-col">
      <header className="px-4 pt-4 text-xl font-semibold">IdeaNest</header>
      {(!online || pending > 0) && (
        <p className="mx-4 mt-2 rounded-lg bg-amber-100 px-3 py-1.5 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-100">
          {online ? `Syncing ${pending} change${pending > 1 ? "s" : ""}…` : `Offline - your saved ideas still work${pending ? `, ${pending} change${pending > 1 ? "s" : ""} will sync later` : ""}.`}
        </p>
      )}
      <main className="flex-1 pb-20">
        {tab === "today" && <Today refreshKey={refreshKey} />}
        {tab === "gallery" && <Gallery refreshKey={refreshKey} onOpen={setLearningId} />}
        {tab === "stash" && <Stash refreshKey={refreshKey} />}
        {tab === "capture" && (
          <Capture
            initialUrl={initialUrl}
            onLearn={setLearningId}
            onSaved={() => setRefreshKey((k) => k + 1)}
          />
        )}
      </main>
      <nav className="fixed inset-x-0 bottom-0 border-t border-neutral-200 bg-background pb-[env(safe-area-inset-bottom)] dark:border-neutral-800">
        <div className="mx-auto grid max-w-xl grid-cols-4">
          {TABS.map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`flex flex-col items-center py-2 text-xs ${tab === t.id ? "font-semibold text-indigo-600" : "text-neutral-500"}`}
            >
              <span className="text-lg">{t.icon}</span>
              {t.label}
            </button>
          ))}
        </div>
      </nav>
    </div>
  );
}
