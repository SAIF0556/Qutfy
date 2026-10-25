import type { Depth } from "./store";

export type LlmInput =
  | { kind: "text"; title?: string; text: string }
  | { kind: "youtube"; url: string }
  | { kind: "pdf"; base64: string; title?: string };

export type LlmResult = {
  title: string;
  ideas: { text: string; tags: string[] }[];
};

export const DEPTHS: Depth[] = ["quick", "standard", "deep", "auto"];

const BASE = `You distill content into a personal knowledge stash of "idea cards".
Each card is 1-3 sentences, self-contained (understandable without the source), concrete and
insightful - no filler, no "the author says". Add 1-3 short lowercase topic tags per card.
Order the cards as a learning path: foundations first, then build on them.
Also return a short, clear title for the content.
Respond with JSON only: {"title": string, "ideas": [{"text": string, "tags": string[]}]}`;

const COUNT: Record<Depth, string> = {
  quick: "Extract only the 3 to 5 most important takeaways. Skip detail and examples.",
  standard: "Extract 6 to 10 cards covering the main ideas with the key supporting points.",
  deep: "Extract 12 to 20 cards: main ideas plus mechanisms, evidence, examples, caveats and nuance. Do not pad - every card must add something new.",
  auto: `Choose the number of cards yourself, between 3 and 25, from how much real substance there is.
Judge by conceptual density, NOT by length: a short but dense piece can deserve many cards,
while a long, repetitive or padded one deserves few.`,
};

export function extractIdeas(input: LlmInput, depth: Depth = "standard") {
  return run({
    system: `${BASE}\n\n${COUNT[depth] ?? COUNT.standard}`,
    input,
    prompt: "Distill the content above into idea cards.",
    depth,
  });
}

/** Expand one idea into 3-6 more detailed child cards ("Go Deep"). */
export function deepenIdea(a: {
  idea: string;
  sourceTitle: string;
  context: LlmInput | null;
  siblings: string[];
}) {
  return run({
    system: `${BASE}

You are going DEEPER on one idea. Return 3 to 6 cards that explain it in more detail: the mechanism
or reasoning behind it, concrete examples, evidence, edge cases, and how to apply it. Use the source
if provided; otherwise use well-established knowledge and stay accurate. Do not repeat the idea or
its sibling ideas. Use the idea's topic as the title.`,
    input: a.context ?? undefined,
    prompt: `Source: "${a.sourceTitle}"\nIdea to go deeper on: "${a.idea}"\nOther ideas already covered (do not repeat): ${
      a.siblings.slice(0, 15).join(" | ") || "none"
    }`,
    depth: "deep",
    deeper: true,
  });
}

type Task = {
  system: string;
  input?: LlmInput;
  prompt: string;
  depth: Depth;
  deeper?: boolean;
};

async function run(t: Task): Promise<LlmResult> {
  const provider = process.env.LLM_PROVIDER || "gemini";
  if (provider === "mock") return mock(t);
  try {
    return await (provider === "openai" ? openaiCompatible(t) : gemini(t));
  } catch (e) {
    if (e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError"))
      throw new Error("The LLM didn't respond within 55 seconds. Try again, or check the model name in .env.local.");
    throw e;
  }
}

function clean(raw: string): LlmResult {
  const json = JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/g, ""));
  const ideas = (Array.isArray(json.ideas) ? json.ideas : [])
    .filter((i: { text?: unknown }) => typeof i?.text === "string" && i.text.trim())
    .map((i: { text: string; tags?: unknown }) => ({
      text: i.text.trim(),
      tags: Array.isArray(i.tags) ? i.tags.map(String) : [],
    }));
  if (!ideas.length) throw new Error("The model returned no ideas for this content.");
  return { title: String(json.title || "Untitled"), ideas };
}

async function gemini(t: Task): Promise<LlmResult> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error("GEMINI_API_KEY is not set. Get a free key at aistudio.google.com/apikey.");
  const model = process.env.GEMINI_MODEL || "gemini-3.8-flash";

  const parts: unknown[] = [];
  const input = t.input;
  if (input?.kind === "youtube") parts.push({ fileData: { fileUri: input.url } });
  else if (input?.kind === "pdf")
    parts.push({ inlineData: { mimeType: "application/pdf", data: input.base64 } });
  else if (input)
    parts.push({ text: `${input.title ? `Title: ${input.title}\n\n` : ""}${input.text}` });
  parts.push({ text: t.prompt });

  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
    {
      method: "POST",
      signal: AbortSignal.timeout(55_000),
      headers: { "content-type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: t.system }] },
        contents: [{ role: "user", parts }],
        generationConfig: {
          responseMimeType: "application/json",
          responseSchema: {
            type: "OBJECT",
            properties: {
              title: { type: "STRING" },
              ideas: {
                type: "ARRAY",
                items: {
                  type: "OBJECT",
                  properties: {
                    text: { type: "STRING" },
                    tags: { type: "ARRAY", items: { type: "STRING" } },
                  },
                  required: ["text", "tags"],
                },
              },
            },
            required: ["title", "ideas"],
          },
        },
      }),
    },
  );
  if (res.status === 429)
    throw new Error("Gemini free-tier rate limit hit. Wait a minute and try again.");
  if (!res.ok) throw new Error(`Gemini error ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error("Gemini returned an empty response (content may be blocked).");
  return clean(text);
}

async function openaiCompatible(t: Task): Promise<LlmResult> {
  if (t.input && t.input.kind !== "text")
    throw new Error("This provider only supports text/articles. Use LLM_PROVIDER=gemini for YouTube and PDFs.");
  const key = process.env.LLM_API_KEY;
  if (!key) throw new Error("LLM_API_KEY is not set.");
  const base = (process.env.LLM_BASE_URL || "https://api.groq.com/openai/v1").replace(/\/$/, "");
  const content = `${t.input?.kind === "text" ? t.input.text.slice(0, t.deeper ? 8_000 : 20_000) + "\n\n" : ""}${t.prompt}`;
  const call = () =>
    fetch(`${base}/chat/completions`, {
      method: "POST",
      signal: AbortSignal.timeout(55_000),
      headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model: process.env.LLM_MODEL || "openai/gpt-oss-120b",
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: t.system },
          { role: "user", content },
        ],
      }),
    });
  let res = await call();
  if (res.status === 429) {
    const body = await res.text();
    const m = /try again in (?:(\d+)m)?([\d.]+)s/i.exec(body);
    const wait = m ? Number(m[1] ?? 0) * 60 + Number(m[2]) : null;
    if (wait !== null && wait <= 20) {
      await new Promise((r) => setTimeout(r, wait * 1000 + 300));
      res = await call();
    }
    if (res.status === 429)
      throw new Error(`LLM rate limit hit (free tier). Try again${wait !== null ? ` in ${Math.ceil(wait)}s` : " in a minute"}.`);
  }
  if (!res.ok) throw new Error(`LLM error ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const data = await res.json();
  return clean(data?.choices?.[0]?.message?.content ?? "");
}

// Offline stand-in used for testing without a key.
function mock(t: Task): LlmResult {
  if (t.deeper) {
    const idea = /Idea to go deeper on: "(.*)"/.exec(t.prompt)?.[1] ?? "idea";
    return {
      title: "Deeper",
      ideas: ["mechanism", "example", "caveat"].map((k) => ({
        text: `Deeper (${k}) on: ${idea.slice(0, 80)}`,
        tags: ["mock", "deeper"],
      })),
    };
  }
  const text = t.input?.kind === "text" ? t.input.text : "";
  const sentences = text.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter((s) => s.length > 40);
  const n = { quick: 2, standard: 4, deep: 8, auto: Math.min(10, Math.ceil(sentences.length / 2)) }[t.depth];
  const ideas = (sentences.length ? sentences : ["Mock idea from a non-text source, long enough."])
    .slice(0, n)
    .map((s) => ({ text: s, tags: ["mock"] }));
  return { title: (t.input?.kind === "text" && t.input.title) || "Mock title", ideas };
}
