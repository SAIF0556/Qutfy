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

/** Prompt text for distilling a source. Shared by the live providers and the nightly laptop script. */
export function extractPrompt(depth: Depth) {
  return {
    system: `${BASE}\n\n${COUNT[depth] ?? COUNT.standard}`,
    prompt: "Distill the content above into idea cards.",
  };
}

/** Prompt text for "Go Deep" on one idea. */
export function deepenPrompt(a: { idea: string; sourceTitle: string; siblings: string[] }) {
  return {
    system: `${BASE}

You are going DEEPER on one idea. Return 3 to 6 cards that explain it in more detail: the mechanism
or reasoning behind it, concrete examples, evidence, edge cases, and how to apply it. Use the source
if provided; otherwise use well-established knowledge and stay accurate. Do not repeat the idea or
its sibling ideas. Use the idea's topic as the title.`,
    prompt: `Source: "${a.sourceTitle}"\nIdea to go deeper on: "${a.idea}"\nOther ideas already covered (do not repeat): ${
      a.siblings.slice(0, 15).join(" | ") || "none"
    }`,
  };
}

export function extractIdeas(input: LlmInput, depth: Depth = "standard") {
  return run({ ...extractPrompt(depth), input, depth });
}

/** Expand one idea into 3-6 more detailed child cards ("Go Deep"). */
export function deepenIdea(a: {
  idea: string;
  sourceTitle: string;
  context: LlmInput | null;
  siblings: string[];
}) {
  return run({
    ...deepenPrompt(a),
    input: a.context ?? undefined,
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
    if (provider === "openai") return await openaiCompatible(t);
    if (provider === "anthropic") return await anthropic(t);
    return await gemini(t);
  } catch (e) {
    if (e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError"))
      throw new Error("The LLM didn't respond within 55 seconds. Try again, or pick a smaller depth.");
    throw e;
  }
}

/** Parses a model reply (JSON, possibly fenced) into validated idea cards. */
export function parseIdeas(raw: string): LlmResult {
  return clean(raw);
}

function clean(raw: string): LlmResult {
  const body = raw.replace(/^```(?:json)?\s*|\s*```$/g, "");
  const json = JSON.parse(body.slice(body.indexOf("{"), body.lastIndexOf("}") + 1));
  const ideas = (Array.isArray(json.ideas) ? json.ideas : [])
    .filter((i: { text?: unknown }) => typeof i?.text === "string" && i.text.trim())
    .map((i: { text: string; tags?: unknown }) => ({
      text: i.text.trim(),
      tags: Array.isArray(i.tags) ? i.tags.map(String) : [],
    }));
  if (!ideas.length) throw new Error("The model returned no ideas for this content.");
  return { title: String(json.title || "Untitled"), ideas };
}

type GeminiTier = { model: string; thinkingLevel?: "LOW" | "MEDIUM" | "HIGH"; maxOutputTokens: number };

// Ordered from most capable to most free-tier headroom. Thinking tokens count toward maxOutputTokens.
const GEMINI_CHAIN: GeminiTier[] = [
  { model: "gemini-4-hydrogen", thinkingLevel: "MEDIUM", maxOutputTokens: 2048 },
  { model: "gemini-3.8-flash", thinkingLevel: "LOW", maxOutputTokens: 1536 },
  { model: "gemini-3.5-flash-lite", maxOutputTokens: 1024 },
];

// Model -> time (ms) its rate-limit cooldown ends. Lives per server instance: serverless instances don't share it.
const cooldownUntil = new Map<string, number>();

// The capture routes allow 60 s, so the whole chain, waits included, has to fit in this.
const GEMINI_BUDGET_MS = 55_000;
const GEMINI_ROUNDS = 2;

function isRateLimited(status: number, body: string) {
  const msg = body.toLowerCase();
  return status === 429 || status === 503 || msg.includes("resource_exhausted") || msg.includes("quota");
}

function cooldownMs(body: string) {
  // Google says when to retry either in the message ("Please retry in 30.3s") or as RetryInfo ("retryDelay": "30s").
  const m = /retry in ([\d.]+)s/i.exec(body) ?? /"retryDelay":\s*"([\d.]+)s"/.exec(body);
  return m ? Math.ceil(parseFloat(m[1]) * 1000) : 60_000; // default: one RPM/TPM window
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function gemini(t: Task): Promise<LlmResult> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error("GEMINI_API_KEY is not set. Get a free key at aistudio.google.com/apikey.");

  const parts: unknown[] = [];
  const input = t.input;
  if (input?.kind === "youtube") parts.push({ fileData: { fileUri: input.url } });
  else if (input?.kind === "pdf")
    parts.push({ inlineData: { mimeType: "application/pdf", data: input.base64 } });
  else if (input)
    parts.push({ text: `${input.title ? `Title: ${input.title}\n\n` : ""}${input.text}` });
  parts.push({ text: t.prompt });

  const request = {
    systemInstruction: { parts: [{ text: t.system }] },
    contents: [{ role: "user", parts }],
  };
  const responseSchema = {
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
  };

  const deadline = Date.now() + GEMINI_BUDGET_MS;
  const cutOff = new Set<string>(); // models whose reply hit maxOutputTokens: a retry would be cut off again

  // A round is one pass over the models that are free; waiting for a cooldown doesn't use one up.
  for (let round = 0; round < GEMINI_ROUNDS; ) {
    const now = Date.now();
    const usable = GEMINI_CHAIN.filter((tier) => !cutOff.has(tier.model));
    if (!usable.length) break;
    const ready = usable.filter((tier) => (cooldownUntil.get(tier.model) ?? 0) <= now);

    // Every model is cooling down: wait (with jitter) for the first to come back, but only if it is back
    // within 15 s and the call still fits the time budget afterwards. Otherwise fail now with a retry hint.
    if (!ready.length) {
      const soonest = Math.min(...usable.map((tier) => cooldownUntil.get(tier.model) ?? now));
      const wait = Math.max(1000, soonest - now) + Math.floor(Math.random() * 1000);
      if (wait > 16_000 || now + wait > deadline - 10_000) break;
      await sleep(wait);
      continue;
    }
    round++;

    for (const tier of ready) {
      const remaining = deadline - Date.now();
      if (remaining < 5_000) break;
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${tier.model}:generateContent`,
        {
          method: "POST",
          signal: AbortSignal.timeout(remaining),
          headers: { "content-type": "application/json", "x-goog-api-key": key },
          body: JSON.stringify({
            ...request,
            generationConfig: {
              responseMimeType: "application/json",
              responseSchema,
              maxOutputTokens: tier.maxOutputTokens,
              ...(tier.thinkingLevel && { thinkingConfig: { thinkingLevel: tier.thinkingLevel } }),
            },
          }),
        },
      );

      if (!res.ok) {
        const body = await res.text();
        if (isRateLimited(res.status, body)) {
          const ms = cooldownMs(body);
          cooldownUntil.set(tier.model, Date.now() + ms);
          console.warn(`[Gemini] ${tier.model} rate-limited for ${ms} ms, falling back.`);
          continue; // try the next model straight away
        }
        // Anything else (400, 401, 403...) is not fixed by another model: surface it.
        throw new Error(`Gemini error ${res.status} (${tier.model}): ${body.slice(0, 300)}`);
      }

      const data = await res.json();
      const candidate = data?.candidates?.[0];
      if (candidate?.finishReason === "MAX_TOKENS") {
        cutOff.add(tier.model);
        console.warn(`[Gemini] ${tier.model} hit its ${tier.maxOutputTokens}-token cap, falling back.`);
        continue;
      }
      const text = (candidate?.content?.parts ?? []).find(
        (p: { text?: unknown; thought?: boolean }) => typeof p.text === "string" && !p.thought,
      )?.text;
      if (!text) throw new Error("Gemini returned an empty response (content may be blocked).");
      return clean(text);
    }
  }

  if (cutOff.size === GEMINI_CHAIN.length)
    throw new Error("This content needs a longer answer than the Gemini models allow. Try a smaller depth.");
  const nextFree = Math.min(...GEMINI_CHAIN.map((tier) => cooldownUntil.get(tier.model) ?? Infinity));
  const secs = Number.isFinite(nextFree) ? Math.max(1, Math.ceil((nextFree - Date.now()) / 1000)) : 60;
  throw new Error(`Every Gemini model is at its free-tier limit right now. Try again in about ${secs}s.`);
}

async function anthropic(t: Task): Promise<LlmResult> {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) throw new Error("ANTHROPIC_API_KEY is not set (create one at console.anthropic.com).");
  const input = t.input;
  if (input?.kind === "youtube")
    throw new Error("Claude can't watch YouTube links. Use LLM_PROVIDER=gemini for videos.");
  const content: unknown[] = [];
  if (input?.kind === "pdf")
    content.push({ type: "document", source: { type: "base64", media_type: "application/pdf", data: input.base64 } });
  else if (input) content.push({ type: "text", text: input.text });
  content.push({ type: "text", text: t.prompt });

  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    signal: AbortSignal.timeout(55_000),
    headers: {
      "content-type": "application/json",
      "x-api-key": key,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: process.env.ANTHROPIC_MODEL || "claude-haiku-5-5",
      max_tokens: t.depth === "deep" || t.depth === "auto" ? 8000 : 4000,
      system: t.system,
      messages: [{ role: "user", content }],
    }),
  });
  if (res.status === 429) throw new Error("Claude API rate limit hit. Try again shortly.");
  if (!res.ok) throw new Error(`Claude API error ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const data = await res.json();
  const text = (data?.content ?? []).find((b: { type: string }) => b.type === "text")?.text;
  return clean(text ?? "");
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
