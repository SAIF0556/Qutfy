#!/usr/bin/env node
// Nightly batch: run on your laptop. Pulls everything you saved "for later" (and Go Deep branches that
// don't exist yet) from your deployed IdeaNest, writes the cards with Claude Code (`claude -p`, i.e. your
// Claude plan - no API key), and uploads them. Your phone then has everything ready, even offline.
//
//   npm run nightly                 process the queue + pre-build up to 40 Go Deep branches
//   npm run nightly -- --deeper=100 pre-build more branches   (--no-deeper skips them, --dry just lists)
//   npm run watch                   keep running while the laptop is open: tells the app "laptop is on" and
//                                   builds anything you tap "Learn now" on within seconds
import { execFile, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

function loadEnvFile(file) {
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && !line.trim().startsWith("#") && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
  }
}
loadEnvFile(".env.nightly");

const BASE = (process.env.IDEANEST_URL || "").replace(/\/$/, "");
const PASS = process.env.IDEANEST_PASSPHRASE ?? "";
const MODEL = process.env.NIGHTLY_MODEL || "claude-opus-5-5";
const EFFORT = process.env.NIGHTLY_EFFORT || "high";
const CLAUDE = process.env.CLAUDE_BIN || "claude";
const args = process.argv.slice(2);
const DRY = args.includes("--dry");
const WATCH = args.includes("--watch");
const deeperArg = args.find((a) => a.startsWith("--deeper"));
const DEEPER = args.includes("--no-deeper") ? 0 : deeperArg?.includes("=") ? Number(deeperArg.split("=")[1]) : 40;
const MAX_CHARS = 60_000;

if (!BASE) {
  console.error("Set IDEANEST_URL (e.g. https://your-app.vercel.app) in .env.nightly or the environment.");
  process.exit(1);
}

let cookie = "";
async function call(path, init = {}) {
  const res = await fetch(BASE + path, {
    ...init,
    headers: { "content-type": "application/json", ...(cookie && { cookie }), ...init.headers },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `${path} -> HTTP ${res.status}`);
  return { data, res };
}

async function login() {
  const { res } = await call("/api/login", { method: "POST", body: JSON.stringify({ passphrase: PASS }) });
  cookie = res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
}

function runClaude(system, input) {
  return new Promise((resolve, reject) => {
    const p = spawn(CLAUDE, ["-p", "--model", MODEL, "--effort", EFFORT, "--tools", "", "--no-session-persistence", "--system-prompt", system], {
      stdio: ["pipe", "pipe", "pipe"],
    });
    let out = "";
    let err = "";
    const timer = setTimeout(() => { p.kill(); reject(new Error("claude timed out after 6 minutes")); }, 360_000);
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    p.on("error", (e) => { clearTimeout(timer); reject(new Error(`could not start '${CLAUDE}': ${e.message}`)); });
    p.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0 && out.trim()) resolve(out);
      else reject(new Error(`claude exited ${code}: ${(err || out).slice(0, 300)}`));
    });
    p.stdin.end(input);
  });
}

const run = (cmd, argv) =>
  new Promise((resolve, reject) =>
    execFile(cmd, argv, { maxBuffer: 64 * 1024 * 1024, timeout: 180_000 }, (e, stdout) =>
      e ? reject(e.code === "ENOENT" ? new Error(`'${cmd}' is not installed`) : e) : resolve(stdout),
    ),
  );

const transcripts = new Map();
async function transcript(url) {
  if (transcripts.has(url)) return transcripts.get(url);
  const dir = mkdtempSync(join(tmpdir(), "ideanest-"));
  try {
    // Only plain English tracks: "en.*" also asks for auto-translations, which YouTube rate-limits (429).
    let failure = null;
    await run("yt-dlp", ["--skip-download", "--write-subs", "--write-auto-subs", "--sub-langs", "en,en-orig,en-US,en-GB", "--sub-format", "vtt", "-o", join(dir, "v"), url]).catch((e) => (failure = e));
    const file = readdirSync(dir).find((f) => f.endsWith(".vtt"));
    if (!file) throw new Error(failure ? `yt-dlp: ${String(failure.message).split("\n").find((l) => l.startsWith("ERROR")) ?? failure.message}` : "no English captions available for this video");
    const lines = [];
    for (const raw of readFileSync(join(dir, file), "utf8").split("\n")) {
      const l = raw.replace(/<[^>]+>/g, "").trim();
      if (!l || /^(WEBVTT|Kind:|Language:|NOTE)/.test(l) || /-->/.test(l) || /^\d+$/.test(l)) continue;
      if (lines[lines.length - 1] !== l) lines.push(l);
    }
    const text = lines.join(" ").slice(0, MAX_CHARS);
    transcripts.set(url, text);
    return text;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function pdfText(url) {
  const dir = mkdtempSync(join(tmpdir(), "ideanest-"));
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const file = join(dir, "doc.pdf");
    (await import("node:fs")).writeFileSync(file, Buffer.from(await res.arrayBuffer()));
    return (await run("pdftotext", ["-layout", file, "-"])).slice(0, MAX_CHARS);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function generate(system, input, importPath) {
  for (let attempt = 1; ; attempt++) {
    try {
      const raw = await runClaude(system, input);
      const { data } = await call(importPath, { method: "POST", body: JSON.stringify({ raw }) });
      return data.count;
    } catch (e) {
      if (attempt >= 2 || !/Unexpected|JSON|no ideas|returned/i.test(e.message)) throw e;
      console.log("   reply wasn't valid JSON, retrying once…");
    }
  }
}

async function processWork(work) {
  let ok = 0;
  const failed = [];

  for (const s of work.sources) {
    process.stdout.write(`• ${s.title.slice(0, 70)} (${s.kind})\n`);
    try {
      let content = s.text;
      if (!content && s.kind === "youtube") content = await transcript(s.url);
      if (!content && s.kind === "pdf" && s.url) content = await pdfText(s.url);
      if (!content) throw new Error("nothing to read (no saved text)");
      const n = await generate(s.system, `Title: ${s.title}\n\n${content.slice(0, MAX_CHARS)}\n\n${s.prompt}`, `/api/sources/${s.id}/import`);
      console.log(`   ✓ ${n} ideas`);
      ok++;
    } catch (e) {
      console.log(`   ✗ ${e.message}`);
      failed.push(s.title);
    }
  }

  for (const d of work.deeper) {
    const label = d.prompt.match(/Idea to go deeper on: "(.{0,60})/)?.[1] ?? d.cardId;
    process.stdout.write(`• Go Deep: ${label}…\n`);
    try {
      let context = d.context;
      if (!context && d.sourceKind === "youtube" && d.sourceUrl) context = await transcript(d.sourceUrl).catch(() => null);
      const n = await generate(d.system, `${context ? `Source text:\n${context.slice(0, 20_000)}\n\n` : ""}${d.prompt}`, `/api/cards/${d.cardId}/import`);
      console.log(`   ✓ ${n} cards`);
      ok++;
    } catch (e) {
      console.log(`   ✗ ${e.message}`);
      failed.push(`deeper:${label}`);
    }
  }

  return { ok, failed };
}

async function main() {
  await login();
  if (WATCH) return watch();
  const { data: work } = await call(`/api/nightly?deeper=${DEEPER}`);
  console.log(`Queue: ${work.sources.length} saved item(s), ${work.deeper.length} Go Deep branch(es) to build. Model: ${MODEL}`);
  if (DRY) {
    for (const s of work.sources) console.log(`  [${s.kind}] ${s.title}`);
    return;
  }
  const { ok, failed } = await processWork(work);
  console.log(`\nDone: ${ok} succeeded, ${failed.length} failed.`);
  if (failed.length) process.exitCode = 1;
}

async function watch() {
  console.log(`Watching ${BASE} - the app now shows your laptop as ON. Ctrl+C to stop. Model: ${MODEL}`);
  // Ping on its own timer: building a long item can take minutes and the app would think the laptop left.
  setInterval(() => call("/api/laptop", { method: "POST" }).catch(() => {}), 15_000);
  const bad = new Set(); // sources that failed this session, so we don't retry them in a loop
  for (;;) {
    try {
      await call("/api/laptop", { method: "POST" });
      const { data } = await call("/api/nightly?deeper=0");
      const sources = data.sources.filter((s) => !bad.has(s.id));
      const deeper = data.deeper.filter((d) => !bad.has(d.cardId)); // only branches you tapped Go Deep on
      if (sources.length || deeper.length) {
        const { failed } = await processWork({ sources, deeper });
        for (const s of sources) if (failed.includes(s.title)) bad.add(s.id);
        for (const d of deeper) if (failed.some((f) => f.startsWith("deeper:") && d.prompt.includes(f.slice(7)))) bad.add(d.cardId);
      }
    } catch (e) {
      console.log(`(${e.message})`);
      if (/401|passphrase|Unauthorized/i.test(e.message)) await login().catch(() => {});
    }
    await new Promise((r) => setTimeout(r, 15_000));
  }
}

main().catch((e) => {
  console.error("nightly failed:", e.message);
  process.exit(1);
});
