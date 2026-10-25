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
      ],
      "write",
    )
    .then(() => client);
}

export function db(): Promise<Client> {
  return (g.__db ??= open());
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
}) {
  const id = crypto.randomUUID();
  await (await db()).execute({
    sql: `INSERT INTO sources (id, url, title, kind, created_at) VALUES (?, ?, ?, ?, ?)`,
    args: [id, s.url, s.title, s.kind, Date.now()],
  });
  return id;
}

export async function addCards(
  items: { text: string; tags?: string[] }[],
  opts: { sourceId?: string | null; collectionId?: string | null } = {},
) {
  const now = Date.now();
  const ids: string[] = [];
  const stmts = items.map((it, i) => {
    const id = crypto.randomUUID();
    ids.push(id);
    return {
      sql: `INSERT INTO cards (id, text, tags, due_at, created_at, collection_id, source_id)
            VALUES (?, ?, ?, ?, ?, ?, ?)`,
      args: [
        id,
        it.text.trim(),
        JSON.stringify(normalizeTags(it.tags)),
        now,
        now + i, // keeps original order when sorting by created_at
        opts.collectionId ?? null,
        opts.sourceId ?? null,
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
  await (await db()).execute({ sql: `DELETE FROM cards WHERE id = ?`, args: [id] });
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
