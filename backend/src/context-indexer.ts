import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import fg from "fast-glob";
import pLimit from "p-limit";
import type { EmbeddingBackend } from "./embedding-service.js";
import { embeddingService } from "./embedding-service.js";
import { VectorStore, type StoredChunk } from "./vector-store.js";

const DEFAULT_IGNORE = [
  "**/node_modules/**",
  "**/.git/**",
  "**/dist/**",
  "**/build/**",
  "**/target/**",
  "**/.next/**",
  "**/coverage/**",
  "**/*.png",
  "**/*.jpg",
  "**/*.jpeg",
  "**/*.gif",
  "**/*.webp",
  "**/*.ico",
  "**/*.pdf",
  "**/*.zip",
  "**/*.lock",
];

const TEXT_EXT = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".json",
  ".md",
  ".mdx",
  ".css",
  ".scss",
  ".html",
  ".vue",
  ".svelte",
  ".rs",
  ".go",
  ".py",
  ".rb",
  ".java",
  ".kt",
  ".swift",
  ".c",
  ".h",
  ".cpp",
  ".hpp",
  ".cs",
  ".sql",
  ".yaml",
  ".yml",
  ".toml",
  ".xml",
  ".sh",
  ".dockerfile",
]);

const CHUNK_LINES = 96;
const OVERLAP = 12;

export interface IndexProgress {
  phase: "walking" | "embedding" | "done" | "error";
  filesTotal: number;
  filesDone: number;
  message?: string;
}

export class ContextIndexer {
  private workspaceRoot: string | null = null;
  private store: VectorStore | null = null;
  private watcher: import("chokidar").FSWatcher | null = null;

  setWorkspace(root: string | null, store: VectorStore | null) {
    this.workspaceRoot = root;
    this.store = store;
    void this.stopWatch();
  }

  async stopWatch() {
    if (this.watcher) {
      await this.watcher.close();
      this.watcher = null;
    }
  }

  async startWatch(
    onChange: () => void,
  ): Promise<void> {
    await this.stopWatch();
    if (!this.workspaceRoot) return;
    const ch = await import("chokidar");
    this.watcher = ch.watch(this.workspaceRoot, {
      ignored: (p: string) =>
        p.includes("node_modules") ||
        p.includes("/.git/") ||
        p.includes("/dist/") ||
        p.includes("/target/"),
      ignoreInitial: true,
    });
    let t: NodeJS.Timeout | null = null;
    const debounced = () => {
      if (t) clearTimeout(t);
      t = setTimeout(() => onChange(), 1500);
    };
    this.watcher.on("all", debounced);
  }

  getWorkspace(): string | null {
    return this.workspaceRoot;
  }

  async indexRepo(
    backend: EmbeddingBackend,
    incremental: boolean,
    onProgress?: (p: IndexProgress) => void,
  ): Promise<{ fileCount: number; chunkCount: number }> {
    if (!this.workspaceRoot || !this.store) {
      throw new Error("No workspace open");
    }
    const root = this.workspaceRoot;
    onProgress?.({
      phase: "walking",
      filesTotal: 0,
      filesDone: 0,
      message: "Scanning files…",
    });

    const patterns = ["**/*"];
    const files = await fg(patterns, {
      cwd: root,
      ignore: DEFAULT_IGNORE,
      onlyFiles: true,
      dot: false,
      absolute: false,
    });

    const eligible = files.filter((f) => {
      const ext = path.extname(f).toLowerCase();
      const base = path.basename(f).toLowerCase();
      if (base === "dockerfile" || base.endsWith("dockerfile")) return true;
      return TEXT_EXT.has(ext) || ext === "";
    });

    onProgress?.({
      phase: "embedding",
      filesTotal: eligible.length,
      filesDone: 0,
      message: "Embedding…",
    });

    const limit = pLimit(4);
    let filesDone = 0;

    const tasks = eligible.map((rel) =>
      limit(async () => {
        const abs = path.join(root, rel);
        let content: string;
        try {
          content = fs.readFileSync(abs, "utf8");
        } catch {
          return;
        }
        if (content.length > 1_500_000) {
          content = content.slice(0, 1_500_000) + "\n/* truncated */";
        }
        const fileHash = crypto.createHash("sha256").update(content).digest("hex");

        const lines = content.split(/\r?\n/);
        const chunks: { text: string; start: number; end: number }[] = [];
        for (let start = 0; start < lines.length; start += CHUNK_LINES - OVERLAP) {
          const end = Math.min(lines.length, start + CHUNK_LINES);
          const slice = lines.slice(start, end);
          const text = slice.join("\n");
          if (!text.trim()) continue;
          chunks.push({ text, start: start + 1, end });
          if (end >= lines.length) break;
        }

        const existingIds = new Set(this.store!.listIdsByPath(rel));

        const newRows: StoredChunk[] = [];
        for (let i = 0; i < chunks.length; i++) {
          const c = chunks[i]!;
          const chunkHash = crypto
            .createHash("sha256")
            .update(c.text + fileHash)
            .digest("hex");
          const id = `${rel}#${c.start}-${c.end}`;
          if (incremental) {
            const prev = this.store!.getChunkHash(id);
            if (prev === chunkHash) {
              existingIds.delete(id);
              continue;
            }
          }
          newRows.push({
            id,
            path: rel,
            startLine: c.start,
            endLine: c.end,
            symbol: null,
            content: c.text,
            hash: chunkHash,
            embedding: new Float32Array(1536),
          });
        }

        if (newRows.length) {
          const embeddings = await embeddingService.embedTexts(
            newRows.map((r) => r.content),
            backend,
          );
          for (let j = 0; j < newRows.length; j++) {
            newRows[j]!.embedding = embeddingService.normalize(embeddings[j]!);
            this.store!.upsertChunk(newRows[j]!);
          }
        }

        for (const old of existingIds) {
          this.store!.deleteChunk(old);
        }

        filesDone++;
        onProgress?.({
          phase: "embedding",
          filesTotal: eligible.length,
          filesDone,
        });
      }),
    );

    await Promise.all(tasks);

    this.store.setMeta("lastIndexedAt", String(Date.now()));
    this.store.setMeta("fileCount", String(eligible.length));

    onProgress?.({ phase: "done", filesTotal: eligible.length, filesDone: eligible.length });
    return { fileCount: eligible.length, chunkCount: this.store!.count() };
  }
}
