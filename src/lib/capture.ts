import { parseHTML } from "linkedom";
import { Readability } from "@mozilla/readability";
import { deepenIdea, deepenPrompt, extractIdeas, extractPrompt, parseIdeas, type LlmInput } from "./llm";
import {
  addCards,
  childCards,
  createSource,
  delKv,
  getCard,
  kvKeys,
  setKv,
  getSource,
  queuedSources,
  rootsWithoutChildren,
  sourceCards,
  updateSource,
  type Card,
  type Depth,
} from "./store";

const MAX_CHARS = 60_000;
const MAX_PDF_BYTES = 15 * 1024 * 1024;
const MAX_TREE_DEPTH = 3;
const YT = /^https?:\/\/(?:www\.|m\.)?(?:youtube\.com\/(?:watch\?|shorts\/|live\/)|youtu\.be\/)/i;

export type CaptureArgs = {
  url?: string;
  text?: string;
  /** For text read from a PDF in the browser. */
  title?: string;
  kind?: "pdf";
  file?: { name: string; bytes: Buffer };
  collectionId?: string | null;
  depth?: Depth;
  /** Save to the gallery without calling the LLM yet. */
  deferred?: boolean;
};

type Prepared = {
  input: LlmInput;
  kind: string;
  url: string | null;
  title: string;
  /** Text worth keeping so we can "go deeper" later without refetching. */
  raw: string | null;
};

function assertPublicUrl(raw: string) {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new Error("That doesn't look like a valid URL.");
  }
  const h = u.hostname;
  if (
    !/^https?:$/.test(u.protocol) ||
    h === "localhost" ||
    h.endsWith(".local") ||
    /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|0\.|\[?::1)/.test(h)
  )
    throw new Error("Only public http(s) URLs are supported.");
  return u;
}

async function fetchPage(url: string): Promise<Prepared> {
  const u = assertPublicUrl(url);
  const res = await fetch(u, {
    headers: { "user-agent": "Mozilla/5.0 (compatible; IdeaNest/1.0)", accept: "text/html,application/pdf,*/*" },
    signal: AbortSignal.timeout(20_000),
    redirect: "follow",
  });
  if (!res.ok) throw new Error(`Couldn't fetch the page (HTTP ${res.status}).`);
  const type = res.headers.get("content-type") || "";
  if (type.includes("application/pdf") || u.pathname.toLowerCase().endsWith(".pdf")) {
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > MAX_PDF_BYTES) throw new Error("PDF is larger than 15 MB.");
    const title = decodeURIComponent(u.pathname.split("/").pop() || "PDF");
    return { input: { kind: "pdf", base64: buf.toString("base64"), title }, kind: "pdf", url, title, raw: null };
  }
  const html = await res.text();
  const { document } = parseHTML(html);
  const article = new Readability(document as unknown as Document).parse();
  const text = (article?.textContent || "").replace(/\s+\n/g, "\n").trim();
  if (text.length < 200)
    throw new Error("Couldn't extract readable text from that page (it may need JavaScript or a login).");
  const title = article?.title || u.hostname;
  const body = text.slice(0, MAX_CHARS);
  return { input: { kind: "text", title, text: body }, kind: "article", url, title, raw: body };
}

async function pdfToText(bytes: Buffer) {
  const { extractText, getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(new Uint8Array(bytes));
  const { text } = await extractText(pdf, { mergePages: true });
  const body = text.trim().slice(0, MAX_CHARS);
  if (body.length < 100) throw new Error("Couldn't read text from that PDF (it may be a scan).");
  return body;
}

async function youtubeTitle(url: string) {
  try {
    const r = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(url)}`, {
      signal: AbortSignal.timeout(8_000),
    });
    if (r.ok) return ((await r.json()).title as string) || "YouTube video";
  } catch {}
  return "YouTube video";
}

async function prepare(args: CaptureArgs, keepText = false): Promise<Prepared> {
  if (args.file) {
    if (args.file.bytes.length > MAX_PDF_BYTES) throw new Error("File is larger than 15 MB.");
    if (!/\.pdf$/i.test(args.file.name)) throw new Error("Only PDF uploads are supported.");
    // Saved-for-later PDFs keep their extracted text, since the laptop can't re-download an upload.
    const raw = keepText ? await pdfToText(args.file.bytes) : null;
    return {
      input: { kind: "pdf", base64: args.file.bytes.toString("base64"), title: args.file.name },
      kind: "pdf",
      url: null,
      title: args.file.name,
      raw,
    };
  }
  const url = args.url?.trim();
  if (url) {
    if (YT.test(url))
      return { input: { kind: "youtube", url }, kind: "youtube", url, title: await youtubeTitle(url), raw: null };
    return fetchPage(url);
  }
  const text = args.text?.trim();
  if (text) {
    const body = text.slice(0, MAX_CHARS);
    const title = args.title?.slice(0, 120) || body.split(/\n/)[0].slice(0, 60) || "Pasted text";
    return {
      input: { kind: "text", title: args.title ? title : undefined, text: body },
      kind: args.kind === "pdf" ? "pdf" : "text",
      url: null,
      title,
      raw: body,
    };
  }
  throw new Error("Provide a URL, some text, or a PDF.");
}

export async function capture(args: CaptureArgs) {
  const depth = args.depth ?? "standard";
  const p = await prepare(args, !!args.deferred);

  if (args.deferred) {
    const sourceId = await createSource({
      url: p.url,
      title: p.title,
      kind: p.kind,
      status: "queued",
      depth,
      raw: p.raw,
    });
    return { sourceId, title: p.title, count: 0, status: "queued" as const };
  }

  const result = await extractIdeas(p.input, depth);
  const title = result.title && result.title !== "Untitled" ? result.title : p.title;
  const sourceId = await createSource({ url: p.url, title, kind: p.kind, depth, raw: p.raw });
  const ids = await addCards(result.ideas, { sourceId, collectionId: args.collectionId });
  return { sourceId, title, count: ids.length, status: "ready" as const };
}

/** Process a source that was saved to the gallery for later. */
export async function learnQueued(id: string, depth: Depth) {
  const found = await getSource(id);
  if (!found) throw new Error("Source not found.");
  const { source, raw } = found;
  if (source.status !== "queued") return { sourceId: id, title: source.title, count: source.total };

  let input: LlmInput;
  if (source.kind === "youtube" && source.url) input = { kind: "youtube", url: source.url };
  else if (raw) input = { kind: "text", title: source.title, text: raw };
  else if (source.url) input = (await fetchPage(source.url)).input;
  else throw new Error("Nothing to learn from - the original content wasn't kept.");

  const result = await extractIdeas(input, depth);
  await addCards(result.ideas, { sourceId: id });
  await updateSource(id, { status: "ready", depth, opened: true });
  return { sourceId: id, title: source.title, count: result.ideas.length };
}

const DEEPER_REQ = "deeper_req:";

/** Claude-only Go Deep: record the request; the laptop watcher builds the branch with Claude Code. */
export async function requestDeeper(cardId: string): Promise<{ cards: Card[]; pending: boolean }> {
  const existing = await childCards(cardId);
  if (existing.length) return { cards: existing, pending: false };
  const card = await getCard(cardId);
  if (!card) throw new Error("Card not found.");
  let level = 0;
  for (let c: Card | null = card; c?.parentId; c = await getCard(c.parentId)) level++;
  if (level >= MAX_TREE_DEPTH) throw new Error("This is as deep as the tree goes.");
  await setKv(DEEPER_REQ + cardId, String(Date.now()));
  return { cards: [], pending: true };
}

/** "Go Deep": child cards for one card, generated on first use then kept. */
export async function goDeeper(cardId: string): Promise<Card[]> {
  const existing = await childCards(cardId);
  if (existing.length) return existing;

  const card = await getCard(cardId);
  if (!card) throw new Error("Card not found.");
  let level = 0;
  for (let c: Card | null = card; c?.parentId; c = await getCard(c.parentId)) level++;
  if (level >= MAX_TREE_DEPTH) throw new Error("This is as deep as the tree goes.");

  let context: LlmInput | null = null;
  let sourceTitle = card.sourceTitle ?? "your notes";
  let siblings: string[] = [];
  if (card.sourceId) {
    const found = await getSource(card.sourceId);
    if (found) {
      const { source, raw } = found;
      sourceTitle = source.title;
      if (source.kind === "youtube" && source.url) context = { kind: "youtube", url: source.url };
      else if (raw) context = { kind: "text", title: source.title, text: raw };
    }
    siblings = (await sourceCards(card.sourceId)).filter((c) => c.id !== cardId).map((c) => c.text);
  }

  const result = await deepenIdea({ idea: card.text, sourceTitle, context, siblings });
  const ids = await addCards(result.ideas, {
    sourceId: card.sourceId,
    collectionId: card.collectionId,
    parentId: cardId,
  });
  return (await childCards(cardId)).filter((c) => ids.includes(c.id));
}

// ---- Nightly batch: the laptop script fetches work, runs Claude Code locally, and posts results back ----

/** Everything the nightly script needs: what to process, plus the exact prompts. */
export async function nightlyWork(deeperLimit: number) {
  const sources = (await queuedSources()).map(({ source, raw }) => ({
    id: source.id,
    kind: source.kind,
    url: source.url,
    title: source.title,
    text: raw,
    ...extractPrompt(source.depth ?? "standard"),
  }));

  const deeper: unknown[] = [];
  const requested: Card[] = [];
  for (const key of await kvKeys(DEEPER_REQ)) {
    const card = await getCard(key.slice(DEEPER_REQ.length));
    if (!card || (await childCards(card.id)).length) await delKv(key);
    else requested.push(card);
  }
  const wanted = [...requested];
  if (deeperLimit > 0)
    for (const c of await rootsWithoutChildren(deeperLimit)) if (!wanted.some((w) => w.id === c.id)) wanted.push(c);
  const bySource = new Map<string, Awaited<ReturnType<typeof getSource>>>();
  for (const card of wanted) {
    const sid = card.sourceId;
    if (sid && !bySource.has(sid)) bySource.set(sid, await getSource(sid));
    const found = sid ? bySource.get(sid) : null;
    const siblings = sid ? (await sourceCards(sid)).filter((c) => c.id !== card.id).map((c) => c.text) : [];
    const sourceTitle = found?.source.title ?? card.sourceTitle ?? "your notes";
    deeper.push({
      cardId: card.id,
      sourceKind: found?.source.kind ?? null,
      sourceUrl: found?.source.url ?? null,
      context: found?.raw ? found.raw.slice(0, 20_000) : null,
      ...deepenPrompt({ idea: card.text, sourceTitle, siblings }),
    });
  }
  return { sources, deeper };
}

/** Accepts the raw model reply for a queued source and turns it into cards. */
export async function importSource(id: string, raw: string) {
  const found = await getSource(id);
  if (!found) throw new Error("Source not found.");
  if (found.source.status !== "queued") throw new Error("Source was already processed.");
  const result = parseIdeas(raw);
  await addCards(result.ideas, { sourceId: id });
  await updateSource(id, { status: "ready" });
  return { count: result.ideas.length };
}

/** Accepts the raw model reply for a Go Deep branch. */
export async function importDeeper(cardId: string, raw: string) {
  if ((await childCards(cardId)).length) throw new Error("This card already has a deeper branch.");
  const card = await getCard(cardId);
  if (!card) throw new Error("Card not found.");
  const result = parseIdeas(raw);
  await addCards(result.ideas, { sourceId: card.sourceId, collectionId: card.collectionId, parentId: cardId });
  await delKv(DEEPER_REQ + cardId);
  return { count: result.ideas.length };
}
