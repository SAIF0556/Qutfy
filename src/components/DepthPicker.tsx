"use client";
import type { Depth } from "@/lib/api";

const OPTIONS: { id: Depth; label: string; hint: string }[] = [
  { id: "quick", label: "Quick", hint: "3–5 key takeaways" },
  { id: "standard", label: "Standard", hint: "6–10 ideas" },
  { id: "deep", label: "Deep", hint: "12–20 ideas with nuance and examples" },
  { id: "auto", label: "Auto", hint: "AI picks the count from how dense the content is, not how long" },
];

export default function DepthPicker({ value, onChange }: { value: Depth; onChange: (d: Depth) => void }) {
  return (
    <div>
      <div className="grid grid-cols-4 gap-1 rounded-lg bg-neutral-100 p-1 text-sm dark:bg-neutral-800">
        {OPTIONS.map((o) => (
          <button
            key={o.id}
            type="button"
            onClick={() => onChange(o.id)}
            className={`rounded-md py-1.5 ${value === o.id ? "bg-indigo-600 text-white" : ""}`}
          >
            {o.label}
          </button>
        ))}
      </div>
      <p className="mt-1 text-xs text-neutral-500">{OPTIONS.find((o) => o.id === value)?.hint}</p>
    </div>
  );
}

const KEY = "ideanest_depth";
export function loadDepth(): Depth {
  try {
    const v = localStorage.getItem(KEY);
    if (v === "quick" || v === "standard" || v === "deep" || v === "auto") return v;
  } catch {}
  return "standard";
}
export function saveDepth(d: Depth) {
  try {
    localStorage.setItem(KEY, d);
  } catch {}
}
