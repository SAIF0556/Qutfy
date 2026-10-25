export type LlmInput =
  | { kind: "text"; title?: string; text: string }
  | { kind: "youtube"; url: string }
  | { kind: "pdf"; base64: string; title?: string };

export type LlmResult = {
  title: string;
  ideas: { text: string; tags: string[] }[];
};

const INSTRUCTIONS = `You distill content into a personal knowledge stash.
Extract 5 to 10 standalone "idea cards" from the content. Each card is 1-3 sentences,
self-contained (understandable without the source), concrete and insightful - no filler,
no "the author says". Add 1-3 short lowercase topic tags per card.
Also return a short, clear title for the content.
Respond with JSON only: {"title": string, "ideas": [{"text": string, "tags": string[]}]}`;

export async function extractIdeas(input: LlmInput): Promise<LlmResult> {
  const provider = process.env.LLM_PROVIDER || "gemini";
  if (provider === "mock") return mock(input);
  if (provider === "openai") return openaiCompatible(input);
  return gemini(input);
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

async function gemini(input: LlmInput): Promise<LlmResult> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error("GEMINI_API_KEY is not set. Get a free key at aistudio.google.com/apikey.");
  const model = process.env.GEMINI_MODEL || "gemini-2.5-flash";

  const parts: unknown[] = [];
  if (input.kind === "youtube") parts.push({ fileData: { fileUri: input.url } });
  else if (input.kind === "pdf")
    parts.push({ inlineData: { mimeType: "application/pdf", data: input.base64 } });
  else parts.push({ text: `${input.title ? `Title: ${input.title}\n\n` : ""}${input.text}` });
  parts.push({ text: "Distill the content above into idea cards." });

  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
    {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: INSTRUCTIONS }] },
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

async function openaiCompatible(input: LlmInput): Promise<LlmResult> {
  if (input.kind !== "text")
    throw new Error("This provider only supports text/articles. Use LLM_PROVIDER=gemini for YouTube and PDFs.");
  const key = process.env.LLM_API_KEY;
  if (!key) throw new Error("LLM_API_KEY is not set.");
  const base = (process.env.LLM_BASE_URL || "https://api.groq.com/openai/v1").replace(/\/$/, "");
  const res = await fetch(`${base}/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model: process.env.LLM_MODEL || "llama-3.3-70b-versatile",
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: INSTRUCTIONS },
        { role: "user", content: input.text.slice(0, 24_000) },
      ],
    }),
  });
  if (res.status === 429) throw new Error("LLM rate limit hit. Try again shortly.");
  if (!res.ok) throw new Error(`LLM error ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const data = await res.json();
  return clean(data?.choices?.[0]?.message?.content ?? "");
}

function mock(input: LlmInput): LlmResult {
  if (input.kind !== "text") return { title: "Mock source", ideas: [{ text: "Mock idea from a non-text source.", tags: ["mock"] }] };
  const sentences = input.text
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 40);
  const ideas = sentences.slice(0, 6).map((text) => ({ text, tags: ["mock"] }));
  if (!ideas.length) throw new Error("Not enough text to extract ideas from.");
  return { title: input.title || "Mock title", ideas };
}
