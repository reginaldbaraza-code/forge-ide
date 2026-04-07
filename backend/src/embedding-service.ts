import OpenAI from "openai";
import { getSecret } from "./secrets.js";

export type EmbeddingBackend = "openai" | "ollama";

const OPENAI_EMBED_MODEL = "text-embedding-3-small";
const OLLAMA_EMBED_MODEL = "nomic-embed-text";
const DIM = 1536;

function cosineSimilarity(a: Float32Array, b: Float32Array): number {
  let dot = 0,
    na = 0,
    nb = 0;
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

export class EmbeddingService {
  private ollamaBase = "http://127.0.0.1:11434";

  setOllamaBase(url: string) {
    this.ollamaBase = url.replace(/\/$/, "");
  }

  async embedTexts(
    texts: string[],
    backend: EmbeddingBackend,
  ): Promise<Float32Array[]> {
    if (backend === "openai") {
      const key = await getSecret("openai_api_key");
      if (!key) throw new Error("OpenAI API key not set (Settings → Keys)");
      const client = new OpenAI({ apiKey: key });
      const out: Float32Array[] = [];
      const batchSize = 64;
      for (let i = 0; i < texts.length; i += batchSize) {
        const batch = texts.slice(i, i + batchSize);
        const res = await client.embeddings.create({
          model: OPENAI_EMBED_MODEL,
          input: batch,
        });
        for (const d of res.data) {
          out.push(new Float32Array(d.embedding));
        }
      }
      return out;
    }
    const out: Float32Array[] = [];
    for (const t of texts) {
      const res = await fetch(`${this.ollamaBase}/api/embeddings`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: OLLAMA_EMBED_MODEL, prompt: t }),
      });
      if (!res.ok) {
        const err = await res.text();
        throw new Error(`Ollama embeddings failed: ${err}`);
      }
      const j = (await res.json()) as { embedding: number[] };
      const v = new Float32Array(j.embedding);
      out.push(v);
    }
    return out;
  }

  /** Pad or truncate to fixed dim for storage consistency */
  normalize(vec: Float32Array): Float32Array {
    if (vec.length === DIM) return vec;
    const out = new Float32Array(DIM);
    out.set(vec.subarray(0, Math.min(DIM, vec.length)));
    return out;
  }

  similarity(a: Float32Array, b: Float32Array): number {
    return cosineSimilarity(a, b);
  }
}

export const embeddingService = new EmbeddingService();
