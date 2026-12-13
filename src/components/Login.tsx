"use client";
import { useState } from "react";
import { api, send } from "@/lib/api";

export default function Login({ onDone }: { onDone: () => void }) {
  const [pass, setPass] = useState("");
  const [err, setErr] = useState("");
  return (
    <form
      className="m-auto flex w-full max-w-sm flex-col gap-3 p-6"
      onSubmit={async (e) => {
        e.preventDefault();
        try {
          await api("/api/login", send("POST", { passphrase: pass }));
          onDone();
        } catch (e) {
          setErr((e as Error).message);
        }
      }}
    >
      <div>
        <h1 className="text-2xl font-semibold">Qütfy</h1>
        <p className="text-sm text-neutral-500">Skip the noise. Curated wisdom, plucked daily.</p>
      </div>
      <input
        type="password"
        autoFocus
        value={pass}
        onChange={(e) => setPass(e.target.value)}
        placeholder="Passphrase"
        className="rounded-lg border border-neutral-300 bg-transparent px-3 py-2 dark:border-neutral-700"
      />
      {err && <p className="text-sm text-red-500">{err}</p>}
      <button className="rounded-lg bg-indigo-600 px-3 py-2 font-medium text-white">Unlock</button>
    </form>
  );
}
