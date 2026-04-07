import Database from "better-sqlite3";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export interface StoredChunk {
  id: string;
  path: string;
  startLine: number;
  endLine: number;
  symbol: string | null;
  content: string;
  hash: string;
  embedding: Float32Array;
}

export class VectorStore {
  private db: Database.Database;

  constructor(dbPath: string) {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    this.db = new Database(dbPath);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS chunks (
        id TEXT PRIMARY KEY,
        path TEXT NOT NULL,
        start_line INTEGER NOT NULL,
        end_line INTEGER NOT NULL,
        symbol TEXT,
        content TEXT NOT NULL,
        hash TEXT NOT NULL,
        dim INTEGER NOT NULL,
        embedding BLOB NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_chunks_path ON chunks(path);
      CREATE TABLE IF NOT EXISTS meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `);
  }

  clearWorkspace(): void {
    this.db.exec("DELETE FROM chunks");
  }

  upsertChunk(row: StoredChunk): void {
    const buf = Buffer.from(row.embedding.buffer, row.embedding.byteOffset, row.embedding.byteLength);
    const stmt = this.db.prepare(`
      INSERT INTO chunks (id, path, start_line, end_line, symbol, content, hash, dim, embedding)
      VALUES (@id, @path, @start_line, @end_line, @symbol, @content, @hash, @dim, @embedding)
      ON CONFLICT(id) DO UPDATE SET
        path=excluded.path, start_line=excluded.start_line, end_line=excluded.end_line,
        symbol=excluded.symbol, content=excluded.content, hash=excluded.hash,
        dim=excluded.dim, embedding=excluded.embedding
    `);
    stmt.run({
      id: row.id,
      path: row.path,
      start_line: row.startLine,
      end_line: row.endLine,
      symbol: row.symbol,
      content: row.content,
      hash: row.hash,
      dim: row.embedding.length,
      embedding: buf,
    });
  }

  deleteByPath(filePath: string): void {
    this.db.prepare("DELETE FROM chunks WHERE path = ?").run(filePath);
  }

  listIdsByPath(filePath: string): string[] {
    const rows = this.db
      .prepare("SELECT id FROM chunks WHERE path = ?")
      .all(filePath) as { id: string }[];
    return rows.map((r) => r.id);
  }

  deleteChunk(id: string): void {
    this.db.prepare("DELETE FROM chunks WHERE id = ?").run(id);
  }

  getChunkHash(id: string): string | null {
    const r = this.db.prepare("SELECT hash FROM chunks WHERE id = ?").get(id) as
      | { hash: string }
      | undefined;
    return r?.hash ?? null;
  }

  count(): number {
    const r = this.db.prepare("SELECT COUNT(*) as c FROM chunks").get() as {
      c: number;
    };
    return r.c;
  }

  searchSimilar(
    queryVec: Float32Array,
    topK: number,
  ): Array<{ id: string; score: number; path: string; startLine: number; endLine: number; snippet: string }> {
    const rows = this.db
      .prepare(
        "SELECT id, path, start_line, end_line, content, dim, embedding FROM chunks",
      )
      .all() as Array<{
      id: string;
      path: string;
      start_line: number;
      end_line: number;
      content: string;
      dim: number;
      embedding: Buffer;
    }>;

    const scores: Array<{
      id: string;
      score: number;
      path: string;
      startLine: number;
      endLine: number;
      snippet: string;
    }> = [];

    for (const r of rows) {
      const emb = new Float32Array(
        r.embedding.buffer,
        r.embedding.byteOffset,
        r.embedding.byteLength / 4,
      );
      if (emb.length !== queryVec.length) continue;
      const score = cosine(emb, queryVec);
      scores.push({
        id: r.id,
        score,
        path: r.path,
        startLine: r.start_line,
        endLine: r.end_line,
        snippet: r.content.slice(0, 2000),
      });
    }
    scores.sort((a, b) => b.score - a.score);
    return scores.slice(0, topK);
  }

  setMeta(key: string, value: string): void {
    this.db
      .prepare(
        "INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
      )
      .run(key, value);
  }

  getMeta(key: string): string | null {
    const r = this.db.prepare("SELECT value FROM meta WHERE key = ?").get(key) as
      | { value: string }
      | undefined;
    return r?.value ?? null;
  }
}

function cosine(a: Float32Array, b: Float32Array): number {
  let dot = 0,
    na = 0,
    nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

export function defaultDbPath(workspaceRoot: string): string {
  const safe = Buffer.from(workspaceRoot).toString("base64url");
  return path.join(
    process.env.FORGE_DATA_DIR ??
      path.join(process.env.HOME ?? __dirname, ".forge-ide"),
    "indexes",
    `${safe}.sqlite`,
  );
}
