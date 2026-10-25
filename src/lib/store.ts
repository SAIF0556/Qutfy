import { createClient, type Client, type ResultSet } from "@libsql/client";
import { mkdirSync } from "node:fs";

export type Card = {
  id: string;
  text: string;
  tags: string[];
  starred: boolean;
  box: number;
  dueAt: number;
  createdAt: number;
  collectionId: string | null;
  sourceId: string | null;
  sourceTitle: string | null;
  sourceUrl: string | null;
  parentId: string | null;
  learned: boolean;
};

export type Depth = "quick" | "standard" | "deep" | "auto";

export type Source = {
  id: string;
  url: string | null;
  title: string;
  kind: string;
  status: "queued" | "ready";
  depth: Depth | null;
  resumeIndex: number;
  createdAt: number;
  lastOpened: number | null;
  total: number;
  learned: number;
  deep: number;
};

export type Collection = { id: string; name: string; count: number };

const g = globalThis as unknown as { __db?: Promise<Client> };

function open(): Promise<Client> {
  const url = process.env.DATABASE_URL || "file:data/ideanest.db";
  if (url.startsWith("file:")) mkdirSync("data", { recursive: true });
  const client = createClient({
    url,
    authToken: process.env.DATABASE_AUTH_TOKEN || undefined,
  });
  return client
    .batch(
      [
        `CREATE TABLE IF NOT EXISTS sources (
          id TEXT PRIMARY KEY, url TEXT, title TEXT, kind TEXT, created_at INTEGER NOT NULL)`,
        `CREATE TABLE IF NOT EXISTS collections (
          id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL)`,
        `CREATE TABLE IF NOT EXISTS cards (
          id TEXT PRIMARY KEY, text TEXT NOT NULL, tags TEXT NOT NULL DEFAULT '[]',
          starred INTEGER NOT NULL DEFAULT 0, box INTEGER NOT NULL DEFAULT 0,
          due_at INTEGER NOT NULL, created_at INTEGER NOT NULL,
          collection_id TEXT REFERENCES collections(id) ON DELETE SET NULL,
          source_id TEXT REFERENCES sources(id) ON DELETE SET NULL)`,
        `CREATE INDEX IF NOT EXISTS cards_due ON cards(due_at)`,
        `CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL)`,
      ],
      "write",
    )
    .then(async () => {
      await ensureColumn(client, "sources", "status", "status TEXT NOT NULL DEFAULT 'ready'");
      await ensureColumn(client, "sources", "depth", "depth TEXT");
      await ensureColumn(client, "sources", "raw", "raw TEXT");
      await ensureColumn(client, "sources", "resume_index", "resume_index INTEGER NOT NULL DEFAULT 0");
      await ensureColumn(client, "sources", "last_opened", "last_opened INTEGER");
      await ensureColumn(client, "cards", "parent_id", "parent_id TEXT");
      await ensureColumn(client, "cards", "learned", "learned INTEGER NOT NULL DEFAULT 0");
      await client.batch(
        [
          `CREATE INDEX IF NOT EXISTS cards_source ON cards(source_id)`,
          `CREATE INDEX IF NOT EXISTS cards_parent ON cards(parent_id)`,
        ],
        "write",
      );
      return client;
    });
}

async function ensureColumn(client: Client, table: string, col: string, ddl: string) {
  const info = await client.execute(`PRAGMA table_info(${table})`);
  if (!info.rows.some((r) => r[1] === col))
    await client.execute(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
}

export function db(): Promise<Client> {
  return (g.__db ??= open());
}

export async function setKv(k: string, v: string) {
  await (await db()).execute({
    sql: `INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v`,
    args: [k, v],
  });
}

export async function getKv(k: string) {
  const rs = await (await db()).execute({ sql: `SELECT v FROM kv WHERE k = ?`, args: [k] });
  return (rs.rows[0]?.[0] as string | undefined) ?? null;
}

export async function kvKeys(prefix: string) {
  const rs = await (await db()).execute({ sql: `SELECT k FROM kv WHERE k LIKE ? ORDER BY v ASC`, args: [`${prefix}%`] });
  return rs.rows.map((r) => r[0] as string);
}

export async function delKv(k: string) {
  await (await db()).execute({ sql: `DELETE FROM kv WHERE k = ?`, args: [k] });
}

function rows(rs: ResultSet): Record<string, unknown>[] {
  return rs.rows.map((r) =>
    Object.fromEntries(rs.columns.map((c, i) => [c, r[i]])),
  );
}

function toCard(r: Record<string, unknown>): Card {
  return {
    id: r.id as string,
    text: r.text as string,
    tags: JSON.parse((r.tags as string) || "[]"),
    starred: Number(r.starred) === 1,
    box: Number(r.box),
    dueAt: Number(r.due_at),
    createdAt: Number(r.created_at),
    collectionId: (r.collection_id as string) ?? null,
    sourceId: (r.source_id as string) ?? null,
    sourceTitle: (r.source_title as string) ?? null,
    sourceUrl: (r.source_url as string) ?? null,
    parentId: (r.parent_id as string) ?? null,
    learned: Number(r.learned) === 1,
  };
}

const CARD_SELECT = `SELECT c.*, s.title AS source_title, s.url AS source_url
  FROM cards c LEFT JOIN sources s ON s.id = c.source_id`;

export function normalizeTags(tags: unknown): string[] {
  if (!Array.isArray(tags)) return [];
  const out = tags
    .map((t) => String(t).trim().toLowerCase().replace(/^#/, ""))
    .filter(Boolean);
  return [...new Set(out)].slice(0, 6);
}

export async function createSource(s: {
  url: string | null;
  title: string;
  kind: string;
  status?: "queued" | "ready";
  depth?: Depth | null;
  raw?: string | null;
}) {
  const id = crypto.randomUUID();
  await (await db()).execute({
    sql: `INSERT INTO sources (id, url, title, kind, created_at, status, depth, raw)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [id, s.url, s.title, s.kind, Date.now(), s.status ?? "ready", s.depth ?? null, s.raw ?? null],
  });
  return id;
}

function toSource(r: Record<string, unknown>): Source {
  return {
    id: r.id as string,
    url: (r.url as string) ?? null,
    title: r.title as string,
    kind: r.kind as string,
    status: r.status === "queued" ? "queued" : "ready",
    depth: (r.depth as Depth) ?? null,
    resumeIndex: Number(r.resume_index ?? 0),
    createdAt: Number(r.created_at),
    lastOpened: r.last_opened == null ? null : Number(r.last_opened),
    total: Number(r.total ?? 0),
    learned: Number(r.learned ?? 0),
    deep: Number(r.deep ?? 0),
  };
}

const SOURCE_SELECT = `SELECT s.*,
  (SELECT COUNT(*) FROM cards c WHERE c.source_id = s.id AND c.parent_id IS NULL) AS total,
  (SELECT COUNT(*) FROM cards c WHERE c.source_id = s.id AND c.parent_id IS NULL AND c.learned = 1) AS learned,
  (SELECT COUNT(*) FROM cards c WHERE c.source_id = s.id AND c.parent_id IS NOT NULL) AS deep
  FROM sources s`;

export async function listSources() {
  const rs = await (await db()).execute(
    `${SOURCE_SELECT} ORDER BY COALESCE(s.last_opened, s.created_at) DESC`,
  );
  return rows(rs).map(toSource);
}

export async function getSource(id: string) {
  const rs = await (await db()).execute({ sql: `${SOURCE_SELECT} WHERE s.id = ?`, args: [id] });
  const r = rows(rs)[0];
  return r ? { source: toSource(r), raw: (r.raw as string) ?? null } : null;
}

export async function updateSource(
  id: string,
  p: {
    resumeIndex?: number;
    opened?: boolean;
    status?: "queued" | "ready";
    depth?: Depth;
    title?: string;
  },
) {
  const sets: string[] = [];
  const args: (string | number)[] = [];
  if (typeof p.resumeIndex === "number") {
    sets.push("resume_index = ?");
    args.push(Math.max(0, Math.floor(p.resumeIndex)));
  }
  if (p.opened) {
    sets.push("last_opened = ?");
    args.push(Date.now());
  }
  if (p.status) {
    sets.push("status = ?");
    args.push(p.status);
  }
  if (p.depth) {
    sets.push("depth = ?");
    args.push(p.depth);
  }
  if (p.title) {
    sets.push("title = ?");
    args.push(p.title);
  }
  if (!sets.length) return;
  args.push(id);
  await (await db()).execute({ sql: `UPDATE sources SET ${sets.join(", ")} WHERE id = ?`, args });
}

export async function deleteSource(id: string) {
  const client = await db();
  await client.batch(
    [
      { sql: `DELETE FROM cards WHERE source_id = ?`, args: [id] },
      { sql: `DELETE FROM sources WHERE id = ?`, args: [id] },
    ],
    "write",
  );
}

export async function sourceCards(sourceId: string) {
  const rs = await (await db()).execute({
    sql: `${CARD_SELECT} WHERE c.source_id = ? ORDER BY c.created_at ASC`,
    args: [sourceId],
  });
  return rows(rs).map(toCard);
}

export async function getCard(id: string) {
  const rs = await (await db()).execute({ sql: `${CARD_SELECT} WHERE c.id = ?`, args: [id] });
  const r = rows(rs)[0];
  return r ? toCard(r) : null;
}

/** Sources saved "for later" that still need their cards generated. */
export async function queuedSources() {
  const rs = await (await db()).execute(`${SOURCE_SELECT} WHERE s.status = 'queued' ORDER BY s.created_at ASC`);
  return rows(rs).map((r) => ({ source: toSource(r), raw: (r.raw as string) ?? null }));
}

/** Main-path cards that have no Go Deep branch yet, newest sources first. */
export async function rootsWithoutChildren(limit: number) {
  const rs = await (await db()).execute({
    sql: `${CARD_SELECT} WHERE c.parent_id IS NULL AND c.source_id IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM cards k WHERE k.parent_id = c.id)
          ORDER BY s.created_at DESC, c.created_at ASC LIMIT ?`,
    args: [limit],
  });
  return rows(rs).map(toCard);
}

export async function childCards(parentId: string) {
  const rs = await (await db()).execute({
    sql: `${CARD_SELECT} WHERE c.parent_id = ? ORDER BY c.created_at ASC`,
    args: [parentId],
  });
  return rows(rs).map(toCard);
}

export async function addCards(
  items: { text: string; tags?: string[] }[],
  opts: { sourceId?: string | null; collectionId?: string | null; parentId?: string | null } = {},
) {
  const now = Date.now();
  const ids: string[] = [];
  const stmts = items.map((it, i) => {
    const id = crypto.randomUUID();
    ids.push(id);
    return {
      sql: `INSERT INTO cards (id, text, tags, due_at, created_at, collection_id, source_id, parent_id)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        id,
        it.text.trim(),
        JSON.stringify(normalizeTags(it.tags)),
        now,
        now + i, // keeps original order when sorting by created_at
        opts.collectionId ?? null,
        opts.sourceId ?? null,
        opts.parentId ?? null,
      ],
    };
  });
  if (stmts.length) await (await db()).batch(stmts, "write");
  return ids;
}

export async function listCards(f: {
  q?: string;
  tag?: string;
  collectionId?: string;
  starred?: boolean;
}) {
  const where: string[] = [];
  const args: (string | number)[] = [];
  if (f.q) {
    where.push(`(c.text LIKE ? OR s.title LIKE ? OR c.tags LIKE ?)`);
    const like = `%${f.q}%`;
    args.push(like, like, like);
  }
  if (f.tag) {
    where.push(`c.tags LIKE ?`);
    args.push(`%"${f.tag}"%`);
  }
  if (f.collectionId) {
    where.push(`c.collection_id = ?`);
    args.push(f.collectionId);
  }
  if (f.starred) where.push(`c.starred = 1`);
  const sql = `${CARD_SELECT} ${where.length ? "WHERE " + where.join(" AND ") : ""}
    ORDER BY c.created_at DESC LIMIT 500`;
  return rows(await (await db()).execute({ sql, args })).map(toCard);
}

export async function dueCards(limit = 10) {
  const rs = await (await db()).execute({
    sql: `${CARD_SELECT} WHERE c.due_at <= ? ORDER BY c.due_at ASC LIMIT ?`,
    args: [Date.now(), limit],
  });
  const total = await (await db()).execute({
    sql: `SELECT COUNT(*) AS n FROM cards WHERE due_at <= ?`,
    args: [Date.now()],
  });
  return { cards: rows(rs).map(toCard), totalDue: Number(total.rows[0][0]) };
}

const DAY = 86_400_000;
const INTERVAL_DAYS = [1, 2, 4, 8, 16, 32];

export async function reviewCard(id: string, remembered: boolean) {
  const client = await db();
  const cur = await client.execute({
    sql: `SELECT box FROM cards WHERE id = ?`,
    args: [id],
  });
  if (!cur.rows.length) return false;
  const box = Number(cur.rows[0][0]);
  const next = remembered ? Math.min(box + 1, INTERVAL_DAYS.length - 1) : 0;
  const due = remembered
    ? Date.now() + INTERVAL_DAYS[next] * DAY
    : Date.now() + 10 * 60_000;
  await client.execute({
    sql: `UPDATE cards SET box = ?, due_at = ? WHERE id = ?`,
    args: [next, due, id],
  });
  return true;
}

export async function updateCard(
  id: string,
  p: {
    text?: string;
    tags?: string[];
    starred?: boolean;
    collectionId?: string | null;
    learned?: boolean;
  },
) {
  const sets: string[] = [];
  const args: (string | number | null)[] = [];
  if (typeof p.text === "string" && p.text.trim()) {
    sets.push("text = ?");
    args.push(p.text.trim());
  }
  if (p.tags) {
    sets.push("tags = ?");
    args.push(JSON.stringify(normalizeTags(p.tags)));
  }
  if (typeof p.starred === "boolean") {
    sets.push("starred = ?");
    args.push(p.starred ? 1 : 0);
  }
  if (typeof p.learned === "boolean") {
    sets.push("learned = ?");
    args.push(p.learned ? 1 : 0);
  }
  if (p.collectionId !== undefined) {
    sets.push("collection_id = ?");
    args.push(p.collectionId);
  }
  if (!sets.length) return;
  args.push(id);
  await (await db()).execute({
    sql: `UPDATE cards SET ${sets.join(", ")} WHERE id = ?`,
    args,
  });
}

export async function deleteCard(id: string) {
  await (await db()).execute({
    sql: `WITH RECURSIVE tree(id) AS (
            SELECT id FROM cards WHERE id = ?
            UNION ALL SELECT c.id FROM cards c JOIN tree t ON c.parent_id = t.id)
          DELETE FROM cards WHERE id IN (SELECT id FROM tree)`,
    args: [id],
  });
}

export async function listCollections(): Promise<Collection[]> {
  const rs = await (await db()).execute(
    `SELECT col.id, col.name, COUNT(c.id) AS n FROM collections col
     LEFT JOIN cards c ON c.collection_id = col.id GROUP BY col.id ORDER BY col.name`,
  );
  return rows(rs).map((r) => ({
    id: r.id as string,
    name: r.name as string,
    count: Number(r.n),
  }));
}

export async function createCollection(name: string) {
  const client = await db();
  const existing = await client.execute({
    sql: `SELECT id FROM collections WHERE name = ?`,
    args: [name],
  });
  if (existing.rows.length) return existing.rows[0][0] as string;
  const id = crypto.randomUUID();
  await client.execute({
    sql: `INSERT INTO collections (id, name, created_at) VALUES (?, ?, ?)`,
    args: [id, name, Date.now()],
  });
  return id;
}

export async function deleteCollection(id: string) {
  const client = await db();
  await client.execute({
    sql: `UPDATE cards SET collection_id = NULL WHERE collection_id = ?`,
    args: [id],
  });
  await client.execute({ sql: `DELETE FROM collections WHERE id = ?`, args: [id] });
}

export async function listTags() {
  const rs = await (await db()).execute(`SELECT tags FROM cards`);
  const counts = new Map<string, number>();
  for (const r of rs.rows)
    for (const t of JSON.parse(r[0] as string) as string[])
      counts.set(t, (counts.get(t) ?? 0) + 1);
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([tag, count]) => ({ tag, count }));
}
