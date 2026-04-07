import Fastify from "fastify";
import cors from "@fastify/cors";
import websocket from "@fastify/websocket";
import type { RawData } from "ws";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as secrets from "./secrets.js";
import { embeddingService, type EmbeddingBackend } from "./embedding-service.js";
import { VectorStore, defaultDbPath } from "./vector-store.js";
import { ContextIndexer } from "./context-indexer.js";
import { aiProviderManager } from "./ai-provider-manager.js";
import { unifiedDiff } from "./diff-engine.js";
import { runAgentSession } from "./agent-executor.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export interface ServerState {
  workspaceRoot: string | null;
  store: VectorStore | null;
  indexer: ContextIndexer;
  embedBackend: EmbeddingBackend;
  indexJob: Promise<void> | null;
  ollamaBase: string;
}

export function createServer(state: ServerState) {
  const app = Fastify({ logger: true });

  const pendingApprovals = new Map<
    string,
    { resolve: (v: boolean) => void; timeout: NodeJS.Timeout }
  >();

  app.register(cors, { origin: true });
  app.register(websocket);

  app.get("/health", async () => ({
    ok: true,
    version: "0.1.0",
  }));

  app.get("/workspace", async () => ({
    root: state.workspaceRoot,
  }));

  app.post<{
    Body: { root: string | null };
  }>("/workspace", async (req) => {
    const root = req.body.root;
    if (root) {
      const resolved = path.resolve(root);
      if (!fs.existsSync(resolved)) {
        return { ok: false, error: "Path does not exist" };
      }
      state.workspaceRoot = resolved;
      const dbp = defaultDbPath(resolved);
      state.store = new VectorStore(dbp);
      state.indexer.setWorkspace(resolved, state.store);
      await state.indexer.startWatch(async () => {
        /* debounced re-index could go here */
      });
    } else {
      state.workspaceRoot = null;
      state.store = null;
      state.indexer.setWorkspace(null, null);
    }
    return { ok: true };
  });

  app.get("/index/status", async () => {
    if (!state.store) {
      return {
        indexed: false,
        fileCount: 0,
        chunkCount: 0,
        lastIndexedAt: null as number | null,
      };
    }
    const last = state.store.getMeta("lastIndexedAt");
    const fc = state.store.getMeta("fileCount");
    return {
      indexed: state.store.count() > 0,
      fileCount: fc ? parseInt(fc, 10) : 0,
      chunkCount: state.store.count(),
      lastIndexedAt: last ? parseInt(last, 10) : null,
    };
  });

  app.post<{
    Body: { incremental?: boolean };
  }>("/index/start", async (req, reply) => {
    if (state.indexJob) {
      return reply.code(409).send({ error: "Index already running" });
    }
    const jobId = randomUUID();
    const incremental = req.body?.incremental ?? true;
    state.indexJob = (async () => {
      try {
        await state.indexer.indexRepo(state.embedBackend, incremental);
      } finally {
        state.indexJob = null;
      }
    })();
    return { ok: true, jobId };
  });

  app.post<{
    Body: { query: string; topK?: number };
  }>("/search/semantic", async (req) => {
    if (!state.store || !state.workspaceRoot) {
      return { hits: [] };
    }
    const q = req.body.query;
    const topK = req.body.topK ?? 12;
    const vecs = await embeddingService.embedTexts([q], state.embedBackend);
    const v = embeddingService.normalize(vecs[0]!);
    const raw = state.store.searchSimilar(v, topK);
    return {
      hits: raw.map((h) => ({
        chunkId: h.id,
        path: h.path,
        startLine: h.startLine,
        endLine: h.endLine,
        score: h.score,
        snippet: h.snippet,
      })),
    };
  });

  app.post<{
    Body: {
      service: string;
      account: string;
      password: string;
    };
  }>("/secrets", async (req) => {
    const { service, account, password } = req.body;
    if (service !== "forge-ide") {
      return { ok: false };
    }
    await secrets.setSecret(account, password);
    return { ok: true };
  });

  app.delete<{
    Body: { service: string; account: string };
  }>("/secrets", async (req) => {
    const { service, account } = req.body;
    if (service !== "forge-ide") {
      return { ok: false };
    }
    await secrets.deleteSecret(account);
    return { ok: true };
  });

  app.get("/secrets/get", async (req) => {
    const q = req.query as { service: string; account: string };
    if (q.service !== "forge-ide") {
      return { password: null };
    }
    const password = await secrets.getSecret(q.account);
    return { password };
  });

  app.get("/models", async () => {
    const models = [
      {
        id: "gpt-4o",
        label: "GPT-4o",
        provider: "openai" as const,
        inputPricePerMillion: 2.5,
        outputPricePerMillion: 10,
        contextWindow: 128000,
        supportsTools: true,
      },
      {
        id: "gpt-4o-mini",
        label: "GPT-4o mini",
        provider: "openai" as const,
        inputPricePerMillion: 0.15,
        outputPricePerMillion: 0.6,
        contextWindow: 128000,
        supportsTools: true,
      },
      {
        id: "claude-3-5-sonnet-20241022",
        label: "Claude 3.5 Sonnet",
        provider: "anthropic" as const,
        inputPricePerMillion: 3,
        outputPricePerMillion: 15,
        contextWindow: 200000,
        supportsTools: true,
      },
      {
        id: "claude-3-5-haiku-20241022",
        label: "Claude 3.5 Haiku",
        provider: "anthropic" as const,
        inputPricePerMillion: 1,
        outputPricePerMillion: 5,
        contextWindow: 200000,
        supportsTools: true,
      },
      {
        id: "llama3.2",
        label: "Ollama llama3.2",
        provider: "ollama" as const,
        inputPricePerMillion: 0,
        outputPricePerMillion: 0,
        contextWindow: 128000,
        supportsTools: false,
      },
    ];
    let ollamaModels: typeof models = [];
    try {
      const r = await fetch(`${state.ollamaBase}/api/tags`);
      if (r.ok) {
        const j = (await r.json()) as {
          models?: { name: string }[];
        };
        ollamaModels =
          j.models?.map((m) => ({
            id: m.name,
            label: `Ollama ${m.name}`,
            provider: "ollama" as const,
            inputPricePerMillion: 0,
            outputPricePerMillion: 0,
            contextWindow: 128000,
            supportsTools: false,
          })) ?? [];
      }
    } catch {
      /* ignore */
    }
    return { models: [...models, ...ollamaModels] };
  });

  app.post<{
    Body: {
      provider: "openai" | "anthropic" | "ollama";
      model: string;
      mode?: string;
      messages: { role: string; content: string }[];
      contextChunks?: number;
    };
  }>("/chat/stream", async (req, reply) => {
    reply.raw.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    });

    const send = (obj: unknown) => {
      reply.raw.write(`data: ${JSON.stringify(obj)}\n\n`);
    };

    try {
      const { provider, model, messages, mode } = req.body;
      let ctx = "";
      if (state.store && state.workspaceRoot && req.body.contextChunks !== 0) {
        const lastUser = [...messages].reverse().find((m) => m.role === "user");
        if (lastUser) {
          const vecs = await embeddingService.embedTexts(
            [lastUser.content.slice(0, 8000)],
            state.embedBackend,
          );
          const v = embeddingService.normalize(vecs[0]!);
          const hits = state.store.searchSimilar(v, 8);
          ctx =
            "\n\n--- Repo context ---\n" +
            hits.map((h) => `${h.path}:${h.startLine}\n${h.snippet}`).join("\n---\n");
        }
      }

      const modeHint =
        mode === "debug"
          ? "You are in debug mode: focus on root cause, hypotheses, and minimal fixes.\n"
          : mode === "refactor"
            ? "You are in refactor mode: preserve behavior, improve structure and naming.\n"
            : mode === "generate"
              ? "You are in generate mode: produce complete, idiomatic code.\n"
              : "";

      const sysPrefix = modeHint + (ctx ? `Repository context:${ctx}` : "");

      const chatMessages = [
        ...(sysPrefix
          ? [{ role: "system" as const, content: sysPrefix }]
          : []),
        ...messages.map((m) => ({
          role: m.role as "system" | "user" | "assistant",
          content: m.content,
        })),
      ];

      for await (const chunk of aiProviderManager.streamChat({
        provider,
        model,
        messages: chatMessages,
      })) {
        if (chunk.type === "delta") send({ type: "delta", delta: chunk.delta });
        if (chunk.type === "usage" && chunk.usage)
          send({ type: "usage", usage: chunk.usage });
      }
      send("[DONE]");
    } catch (e) {
      send({
        type: "delta",
        delta: `\n\n[Error] ${String(e)}`,
      });
      send("[DONE]");
    }
    reply.raw.end();
  });

  app.post<{
    Body: {
      provider: string;
      model: string;
      instruction: string;
      selection: string;
      path: string;
      language?: string;
    };
  }>("/edit/inline", async (req) => {
    const b = req.body;
    const provider = b.provider as "openai" | "anthropic" | "ollama";
    const messages = [
      {
        role: "system" as const,
        content:
          "You are a precise coding assistant. Return ONLY the replacement code for the selection, no markdown fences, no explanation.",
      },
      {
        role: "user" as const,
        content: `File: ${b.path}\nInstruction: ${b.instruction}\n\nSelection:\n${b.selection}`,
      },
    ];
    const { text, usage } = await aiProviderManager.completeText({
      provider,
      model: b.model,
      messages,
    });
    return { suggestion: text.trim(), usage };
  });

  app.post<{
    Body: {
      oldText: string;
      newText: string;
      path: string;
    };
  }>("/diff/preview", async (req) => {
    const p = req.body;
    return { patch: unifiedDiff(p.path, p.oldText, p.newText) };
  });

  app.post<{
    Body: {
      path: string;
      content: string;
    };
  }>("/file/write", async (req) => {
    if (!state.workspaceRoot) return { ok: false, error: "No workspace" };
    const abs = path.resolve(state.workspaceRoot, req.body.path);
    if (!abs.startsWith(path.resolve(state.workspaceRoot))) {
      return { ok: false, error: "Invalid path" };
    }
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, req.body.content, "utf8");
    return { ok: true };
  });

  app.get<{
    Querystring: { path: string };
  }>("/file/read", async (req, reply) => {
    if (!state.workspaceRoot) return reply.code(400).send({ error: "No workspace" });
    const rel = (req.query as { path: string }).path;
    const abs = path.resolve(state.workspaceRoot, rel);
    if (!abs.startsWith(path.resolve(state.workspaceRoot))) {
      return reply.code(400).send({ error: "Invalid path" });
    }
    if (!fs.existsSync(abs)) return reply.code(404).send({ error: "Not found" });
    const content = fs.readFileSync(abs, "utf8");
    return { content };
  });

  app.get("/prompts", async () => {
    const dir = path.join(
      process.env.HOME ?? __dirname,
      ".forge-ide",
      "prompts.json",
    );
    try {
      const raw = fs.readFileSync(dir, "utf8");
      return JSON.parse(raw);
    } catch {
      return { presets: [] };
    }
  });

  app.post<{
    Body: { presets: unknown };
  }>("/prompts", async (req) => {
    const dir = path.join(
      process.env.HOME ?? __dirname,
      ".forge-ide",
    );
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, "prompts.json"),
      JSON.stringify(req.body, null, 2),
      "utf8",
    );
    return { ok: true };
  });

  app.get("/settings", async () => {
    const dir = path.join(process.env.HOME ?? __dirname, ".forge-ide", "settings.json");
    try {
      const raw = fs.readFileSync(dir, "utf8");
      return JSON.parse(raw);
    } catch {
      return {
        embedBackend: state.embedBackend,
        ollamaBase: state.ollamaBase,
      };
    }
  });

  app.post<{
    Body: { embedBackend?: EmbeddingBackend; ollamaBase?: string };
  }>("/settings", async (req) => {
    const dir = path.join(process.env.HOME ?? __dirname, ".forge-ide");
    fs.mkdirSync(dir, { recursive: true });
    if (req.body.embedBackend) state.embedBackend = req.body.embedBackend;
    if (req.body.ollamaBase) {
      state.ollamaBase = req.body.ollamaBase.replace(/\/$/, "");
      embeddingService.setOllamaBase(state.ollamaBase);
      aiProviderManager.setOllamaBase(state.ollamaBase);
    }
    fs.writeFileSync(
      path.join(dir, "settings.json"),
      JSON.stringify(
        { embedBackend: state.embedBackend, ollamaBase: state.ollamaBase },
        null,
        2,
      ),
      "utf8",
    );
    return { ok: true };
  });

  app.get("/agent/ws", { websocket: true }, (socket) => {
      socket.on("message", async (raw: RawData) => {
        let msg: {
          type: string;
          goal?: string;
          provider?: "openai" | "anthropic" | "ollama";
          model?: string;
          requireApproval?: boolean;
          systemPrompt?: string;
          token?: string;
          approve?: boolean;
        };
        try {
          msg = JSON.parse(String(raw));
        } catch {
          return;
        }

        if (msg.type === "approve" && msg.token !== undefined) {
          const p = pendingApprovals.get(msg.token);
          if (p) {
            clearTimeout(p.timeout);
            pendingApprovals.delete(msg.token);
            p.resolve(msg.approve === true);
          }
          return;
        }

        if (msg.type !== "start" || !msg.goal || !msg.provider || !msg.model) {
          return;
        }

        const ctx = {
          workspaceRoot: state.workspaceRoot ?? "",
          store: state.store,
          embedBackend: state.embedBackend,
        };
        if (!ctx.workspaceRoot) {
          socket.send(JSON.stringify({ type: "error", message: "No workspace open" }));
          return;
        }

        await runAgentSession({
          goal: msg.goal,
          provider: msg.provider,
          model: msg.model,
          context: ctx,
          systemPrompt: msg.systemPrompt,
          requireApproval: msg.requireApproval !== false,
          maxSteps: 20,
          send: async (ev) => {
            socket.send(JSON.stringify(ev));
          },
          waitApproval: (token, _detail) =>
            new Promise<boolean>((resolve) => {
              const timeout = setTimeout(() => {
                pendingApprovals.delete(token);
                resolve(false);
              }, 300_000);
              pendingApprovals.set(token, { resolve, timeout });
            }),
        });
      });
  });

  return app;
}
