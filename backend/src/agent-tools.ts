import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import type { VectorStore } from "./vector-store.js";
import { embeddingService } from "./embedding-service.js";
import type { EmbeddingBackend } from "./embedding-service.js";

export interface ToolContext {
  workspaceRoot: string;
  store: VectorStore | null;
  embedBackend: EmbeddingBackend;
}

export type ToolName =
  | "read_file"
  | "write_file"
  | "list_directory"
  | "run_command"
  | "semantic_search"
  | "git_diff"
  | "git_show";

export type ApprovalFn = (detail: string) => Promise<boolean>;

export async function runTool(
  name: ToolName,
  args: Record<string, unknown>,
  ctx: ToolContext,
  opts?: {
    requireApproval?: boolean;
    approve?: ApprovalFn;
  },
): Promise<string> {
  const root = ctx.workspaceRoot;
  const requireApproval = opts?.requireApproval ?? false;
  const approve = opts?.approve;

  const safeJoin = (p: string) => {
    const resolved = path.resolve(root, p);
    if (!resolved.startsWith(path.resolve(root))) {
      throw new Error("Path escapes workspace");
    }
    return resolved;
  };

  const need = async (detail: string) => {
    if (!requireApproval || !approve) return true;
    return approve(detail);
  };

  switch (name) {
    case "read_file": {
      const rel = String(args.path ?? "");
      const abs = safeJoin(rel);
      if (!fs.existsSync(abs)) return `Error: file not found: ${rel}`;
      const max = 200_000;
      let content = fs.readFileSync(abs, "utf8");
      if (content.length > max) {
        content = content.slice(0, max) + "\n/* truncated */";
      }
      return content;
    }
    case "write_file": {
      const rel = String(args.path ?? "");
      const content = String(args.content ?? "");
      if (!(await need(`Write file ${rel} (${content.length} chars)`))) {
        return "User rejected write.";
      }
      const abs = safeJoin(rel);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, content, "utf8");
      return `Wrote ${rel} (${content.length} chars)`;
    }
    case "list_directory": {
      const rel = String(args.path ?? ".");
      const abs = safeJoin(rel);
      if (!fs.existsSync(abs)) return `Error: not found: ${rel}`;
      const entries = fs.readdirSync(abs, { withFileTypes: true });
      return entries
        .map((e) => `${e.isDirectory() ? "dir " : "file"} ${e.name}`)
        .join("\n");
    }
    case "semantic_search": {
      if (!ctx.store) return "Index not ready; run indexing first.";
      const q = String(args.query ?? "");
      const vecs = await embeddingService.embedTexts([q], ctx.embedBackend);
      const v = embeddingService.normalize(vecs[0]!);
      const hits = ctx.store.searchSimilar(v, 8);
      return hits
        .map(
          (h) =>
            `${h.path}:${h.startLine}-${h.endLine} (score ${h.score.toFixed(3)})\n${h.snippet.slice(0, 1200)}`,
        )
        .join("\n\n---\n\n");
    }
    case "git_diff": {
      if (!(await need("Run: git diff --stat"))) return "User skipped git diff.";
      return await execCmd(["git", "-C", root, "diff", "--stat"], root);
    }
    case "git_show": {
      const ref = String(args.ref ?? "HEAD");
      if (!(await need(`Run: git show ${ref}`))) return "User skipped git show.";
      return await execCmd(
        ["git", "-C", root, "show", "--stat", ref],
        root,
      );
    }
    case "run_command": {
      const cmd = String(args.command ?? "");
      if (!(await need(`Run command:\n${cmd}`))) return "User rejected command.";
      const parts = cmd.match(/(?:[^\s"]+|"[^"]*")+/g) ?? [cmd];
      const argv = parts.map((p) => p.replace(/^"|"$/g, ""));
      return await execCmd(argv, root);
    }
    default:
      return "Unknown tool";
  }
}

function execCmd(argv: string[], cwd: string): Promise<string> {
  return new Promise((resolve) => {
    if (!argv[0]) {
      resolve("empty command");
      return;
    }
    const child = spawn(argv[0], argv.slice(1), {
      cwd,
      shell: false,
      env: process.env,
    });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d.toString()));
    child.stderr.on("data", (d) => (err += d.toString()));
    child.on("close", (code) => {
      resolve(
        `exit ${code}\nstdout:\n${out.slice(0, 20_000)}\nstderr:\n${err.slice(0, 20_000)}`,
      );
    });
  });
}

export const TOOL_MANUAL = `You are Forge Agent. Reply with a single JSON object (no markdown fences).

Tools:
- read_file: {"tool":"read_file","args":{"path":"relative/path.ts"}}
- write_file: {"tool":"write_file","args":{"path":"...","content":"..."}}
- list_directory: {"tool":"list_directory","args":{"path":"."}}
- semantic_search: {"tool":"semantic_search","args":{"query":"how auth works"}}
- git_diff: {"tool":"git_diff","args":{}}
- git_show: {"tool":"git_show","args":{"ref":"HEAD"}}
- run_command: {"tool":"run_command","args":{"command":"npm test"}}

When finished: {"tool":"done","args":{"summary":"what you did"}}

Include a short "thought" field when helpful:
{"thought":"...","tool":"read_file","args":{...}}`;
