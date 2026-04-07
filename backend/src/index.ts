import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import type { EmbeddingBackend } from "./embedding-service.js";
import { embeddingService } from "./embedding-service.js";
import { aiProviderManager } from "./ai-provider-manager.js";
import { ContextIndexer } from "./context-indexer.js";
import { createServer, type ServerState } from "./server.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const PORT = parseInt(process.env.FORGE_PORT ?? "17432", 10);

const dataDir = path.join(process.env.HOME ?? __dirname, ".forge-ide");
let embedBackend: EmbeddingBackend = "openai";
let ollamaBase = "http://127.0.0.1:11434";
try {
  const settingsPath = path.join(dataDir, "settings.json");
  if (fs.existsSync(settingsPath)) {
    const s = JSON.parse(fs.readFileSync(settingsPath, "utf8")) as {
      embedBackend?: EmbeddingBackend;
      ollamaBase?: string;
    };
    if (s.embedBackend) embedBackend = s.embedBackend;
    if (s.ollamaBase) ollamaBase = s.ollamaBase;
  }
} catch {
  /* defaults */
}

embeddingService.setOllamaBase(ollamaBase);
aiProviderManager.setOllamaBase(ollamaBase);

const indexer = new ContextIndexer();

const state: ServerState = {
  workspaceRoot: null,
  store: null,
  indexer,
  embedBackend,
  indexJob: null,
  ollamaBase,
};

const app = createServer(state);

app
  .listen({ port: PORT, host: "127.0.0.1" })
  .then(() => {
    console.log(`Forge backend listening on http://127.0.0.1:${PORT}`);
  })
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
