/** HTTP client for local Forge backend */

const DEFAULT_PORT = 17432;

export function getApiBase(): string {
  const fromEnv = import.meta.env.VITE_FORGE_API as string | undefined;
  if (fromEnv) return fromEnv.replace(/\/$/, "");
  return `http://127.0.0.1:${DEFAULT_PORT}`;
}

async function parseJson<T>(res: Response): Promise<T> {
  const text = await res.text();
  if (!res.ok) {
    throw new Error(text || res.statusText);
  }
  return text ? (JSON.parse(text) as T) : ({} as T);
}

export const api = {
  async health() {
    const r = await fetch(`${getApiBase()}/health`);
    return parseJson<{ ok: boolean; version: string }>(r);
  },

  async setWorkspace(root: string | null) {
    const r = await fetch(`${getApiBase()}/workspace`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ root }),
    });
    return parseJson<{ ok: boolean }>(r);
  },

  async getWorkspace() {
    const r = await fetch(`${getApiBase()}/workspace`);
    return parseJson<{ root: string | null }>(r);
  },

  async indexStatus() {
    const r = await fetch(`${getApiBase()}/index/status`);
    return parseJson<{
      indexed: boolean;
      fileCount: number;
      chunkCount: number;
      lastIndexedAt: number | null;
    }>(r);
  },

  async indexStart(options?: { incremental?: boolean }) {
    const r = await fetch(`${getApiBase()}/index/start`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(options ?? {}),
    });
    return parseJson<{ ok: boolean; jobId: string }>(r);
  },

  async semanticSearch(query: string, topK = 12) {
    const r = await fetch(`${getApiBase()}/search/semantic`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query, topK }),
    });
    return parseJson<{ hits: import("@core/types").SemanticHit[] }>(r);
  },

  async storeSecret(
    service: string,
    account: string,
    password: string,
  ): Promise<void> {
    const r = await fetch(`${getApiBase()}/secrets`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ service, account, password }),
    });
    if (!r.ok) throw new Error(await r.text());
  },

  async deleteSecret(service: string, account: string): Promise<void> {
    const r = await fetch(`${getApiBase()}/secrets`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ service, account }),
    });
    if (!r.ok) throw new Error(await r.text());
  },

  async getSecret(service: string, account: string): Promise<string | null> {
    const r = await fetch(
      `${getApiBase()}/secrets/get?${new URLSearchParams({ service, account })}`,
    );
    const j = await parseJson<{ password: string | null }>(r);
    return j.password;
  },

  streamChat(
    body: Record<string, unknown>,
    onChunk: (text: string) => void,
    onUsage?: (u: { inputTokens: number; outputTokens: number; estimatedCostUsd?: number }) => void,
    onDone?: () => void,
  ): { cancel: () => void } {
    const ac = new AbortController();
    (async () => {
      try {
        const res = await fetch(`${getApiBase()}/chat/stream`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
          signal: ac.signal,
        });
        if (!res.ok || !res.body) {
          throw new Error(await res.text());
        }
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        let buf = "";
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          const lines = buf.split("\n");
          buf = lines.pop() ?? "";
          for (const line of lines) {
            if (!line.startsWith("data: ")) continue;
            const data = line.slice(6);
            if (data === "[DONE]") {
              onDone?.();
              return;
            }
            try {
              const ev = JSON.parse(data) as {
                type: string;
                delta?: string;
                usage?: { inputTokens: number; outputTokens: number; estimatedCostUsd?: number };
              };
              if (ev.type === "delta" && ev.delta) onChunk(ev.delta);
              if (ev.type === "usage" && ev.usage) onUsage?.(ev.usage);
            } catch {
              /* ignore parse errors for partial lines */
            }
          }
        }
        onDone?.();
      } catch (e) {
        if ((e as Error).name === "AbortError") return;
        onChunk(`\n\n[Error] ${(e as Error).message}`);
        onDone?.();
      }
    })();
    return { cancel: () => ac.abort() };
  },

  async inlineEdit(body: {
    model: string;
    provider: string;
    instruction: string;
    selection: string;
    path: string;
    language?: string;
  }) {
    const r = await fetch(`${getApiBase()}/edit/inline`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return parseJson<{
      suggestion: string;
      usage: { inputTokens: number; outputTokens: number; estimatedCostUsd?: number };
    }>(r);
  },

  async listModels() {
    const r = await fetch(`${getApiBase()}/models`);
    return parseJson<{ models: import("@core/types").ModelDescriptor[] }>(r);
  },

  wsAgentUrl(): string {
    const base = getApiBase().replace(/^http/, "ws");
    return `${base}/agent/ws`;
  },

  async readFile(relPath: string) {
    const r = await fetch(
      `${getApiBase()}/file/read?path=${encodeURIComponent(relPath)}`,
    );
    if (!r.ok) throw new Error(await r.text());
    return parseJson<{ content: string }>(r);
  },

  async writeFile(relPath: string, content: string) {
    const r = await fetch(`${getApiBase()}/file/write`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: relPath, content }),
    });
    if (!r.ok) throw new Error(await r.text());
    return parseJson<{ ok: boolean }>(r);
  },

  async getSettings() {
    const r = await fetch(`${getApiBase()}/settings`);
    return parseJson<{ embedBackend: string; ollamaBase: string }>(r);
  },

  async saveSettings(body: { embedBackend?: string; ollamaBase?: string }) {
    const r = await fetch(`${getApiBase()}/settings`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return parseJson<{ ok: boolean }>(r);
  },
};
