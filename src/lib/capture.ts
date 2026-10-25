import { parseHTML } from "linkedom";
import { Readability } from "@mozilla/readability";
import { extractIdeas, type LlmInput } from "./llm";
import { addCards, createSource } from "./store";

const MAX_CHARS = 60_000;
const MAX_PDF_BYTES = 15 * 1024 * 1024;
const YT = /^https?:\/\/(?:www\.|m\.)?(?:youtube\.com\/(?:watch\?|shorts\/|live\/)|youtu\.be\/)/i;

export type CaptureArgs = {
  url?: string;
  text?: string;
  file?: { name: string; bytes: Buffer };
  collectionId?: string | null;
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

async function fetchPage(url: string): Promise<LlmInput & { sourceTitle: string }> {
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
    return { kind: "pdf", base64: buf.toString("base64"), title, sourceTitle: title };
  }
  const html = await res.text();
  const { document } = parseHTML(html);
  const article = new Readability(document as unknown as Document).parse();
  const text = (article?.textContent || "").replace(/\s+\n/g, "\n").trim();
  if (text.length < 200)
    throw new Error("Couldn't extract readable text from that page (it may need JavaScript or a login).");
  const title = article?.title || u.hostname;
  return { kind: "text", title, text: text.slice(0, MAX_CHARS), sourceTitle: title };
}

export async function capture(args: CaptureArgs) {
  let input: LlmInput;
  let kind: string;
  let sourceUrl: string | null = null;
  let fallbackTitle = "Untitled";

  if (args.file) {
    if (args.file.bytes.length > MAX_PDF_BYTES) throw new Error("File is larger than 15 MB.");
    if (!/\.pdf$/i.test(args.file.name)) throw new Error("Only PDF uploads are supported.");
    input = { kind: "pdf", base64: args.file.bytes.toString("base64"), title: args.file.name };
    kind = "pdf";
    fallbackTitle = args.file.name;
  } else if (args.url?.trim()) {
    const url = args.url.trim();
    sourceUrl = url;
    if (YT.test(url)) {
      input = { kind: "youtube", url };
      kind = "youtube";
      fallbackTitle = "YouTube video";
    } else {
      const page = await fetchPage(url);
      input = page;
      kind = page.kind === "pdf" ? "pdf" : "article";
      fallbackTitle = page.sourceTitle;
    }
  } else if (args.text?.trim()) {
    input = { kind: "text", text: args.text.trim().slice(0, MAX_CHARS) };
    kind = "text";
    fallbackTitle = "Pasted text";
  } else {
    throw new Error("Provide a URL, some text, or a PDF.");
  }

  const result = await extractIdeas(input);
  const title = result.title && result.title !== "Untitled" ? result.title : fallbackTitle;
  const sourceId = await createSource({ url: sourceUrl, title, kind });
  const ids = await addCards(result.ideas, { sourceId, collectionId: args.collectionId });
  return { sourceId, title, count: ids.length };
}
