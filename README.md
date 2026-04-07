# Forge

Local-first AI IDE for macOS (Tauri + React + Monaco + Node.js). You bring API keys; nothing is sent to a vendor “Forge” cloud—only to the providers you configure (OpenAI, Anthropic, or local Ollama).

## Prerequisites

- **macOS** (primary target; Linux/Windows may work with the same stack)
- **Node.js** 20.19+ or 22.12+ recommended (Vite 5 runs on older 20.x; Vite 7 wants newer Node)
- **Rust** (for Tauri), via [rustup](https://rustup.rs)
- **Xcode Command Line Tools** (macOS)

### Important: project path

Avoid `?`, `#`, or other shell-special characters in the project directory path. **Vite fails to load `vite.config.ts` if the path contains `?`** (e.g. a folder named `cursor?`). Clone into a plain path such as `~/Projects/forge-ide`.

## Install

```bash
cd /path/to/forge-ide
npm install
cd backend && npm install && cd ..
```

## Run (development)

Terminal 1 starts the **local API** (port `17432`) and the **Vite** dev server (`1420`) together:

```bash
npm run dev
```

In another terminal, start the **Tauri shell**:

```bash
npm run tauri:dev
```

Or use `tauri dev` from the project root (same as `npm run tauri:dev`).

## First-time setup

1. With the app running, open **Settings** (gear) and add:
   - **OpenAI** and/or **Anthropic** API keys (stored via **keytar** in the macOS Keychain through the Node backend).
   - **Ollama** base URL if you use local chat/embeddings (default `http://127.0.0.1:11434`).
2. Choose **embedding backend**: OpenAI `text-embedding-3-small` or Ollama `nomic-embed-text` (pull the model in Ollama first).
3. **Open** a workspace folder and run **Index** (or wait for the initial index after open). Indexing walks text-like files, chunks them, embeds, and stores vectors in **SQLite** under `~/.forge-ide/indexes/`.

## Architecture

| Area | Role |
|------|------|
| `src/` | React UI: Monaco, chat, agent timeline, command palette (⌘K), inline AI, settings |
| `core/` | Shared TypeScript types |
| `backend/` | Fastify HTTP + WebSocket: AI streaming, embeddings, vector search, agent tools, Keychain secrets |
| `src-tauri/` | Tauri 2 shell, dialog plugin for folder picker |

### Backend modules (conceptual)

- **AIProviderManager** — OpenAI / Anthropic / Ollama streaming chat; token usage and rough USD estimates for cloud models.
- **EmbeddingService** — OpenAI or Ollama embeddings; vectors normalized to a fixed width for storage.
- **VectorStore** — `better-sqlite3` table of chunks + float32 embeddings; cosine similarity search (scales to moderate repos; very large codebases may need ANN upgrades).
- **ContextIndexer** — File walk with ignores, line-based chunks, incremental hash skips, optional **chokidar** watch hook.
- **AgentExecutor** — JSON tool protocol (read/write files, list dir, semantic search, git, shell) with **per-step approval** when enabled over WebSocket.

## Keyboard shortcuts

- **⌘K** — Command palette
- **⌘⇧L** — Inline “Edit with AI” (with selection)
- **⌘S** — Save current file (via API to workspace)

## Production build notes

- `npm run build` runs `tsc` + `vite build`; `tauri build` bundles the web assets. The **Node API** is not embedded as a single binary here: for a shipped app you would bundle `backend` with `esbuild`/`pkg` and spawn it from Tauri, or reuse sidecar patterns. Development assumes Node runs the backend.
- Set `FORGE_PORT` to change the API port; set `VITE_FORGE_API` in `.env` if the UI must point at a non-default URL.

## Honest scope

Implemented end-to-end: multi-provider chat with retrieval, indexing + semantic search, inline edit with diff preview, agent loop with approvals, Keychain-backed keys, prompt presets (localStorage), VS Code–like split UI. **Not** fully implemented as described in your wish list: rich plugin marketplace, HNSW/LanceDB-scale ANN, automatic test runner loop, and bundled Node for release builds are left as clear upgrade paths (the architecture supports extending them).

## License

MIT (adjust as needed for your product).
