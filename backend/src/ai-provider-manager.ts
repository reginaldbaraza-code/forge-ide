import OpenAI from "openai";
import Anthropic from "@anthropic-ai/sdk";
import { getSecret } from "./secrets.js";

export type ProviderId = "openai" | "anthropic" | "ollama";

export interface ChatMsg {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface StreamChunk {
  type: "delta" | "usage" | "done";
  delta?: string;
  usage?: { inputTokens: number; outputTokens: number; estimatedCostUsd?: number };
}

const PRICES: Record<
  string,
  { in: number; out: number }
> = {
  "gpt-4o": { in: 2.5, out: 10 },
  "gpt-4o-mini": { in: 0.15, out: 0.6 },
  "gpt-4-turbo": { in: 10, out: 30 },
  "claude-3-5-sonnet-20241022": { in: 3, out: 15 },
  "claude-3-5-haiku-20241022": { in: 1, out: 5 },
  "claude-3-opus-20240229": { in: 15, out: 75 },
};

function estimateCost(
  model: string,
  inputTokens: number,
  outputTokens: number,
): number | undefined {
  const p = PRICES[model];
  if (!p) return undefined;
  return (inputTokens / 1e6) * p.in + (outputTokens / 1e6) * p.out;
}

export class AIProviderManager {
  private ollamaBase = "http://127.0.0.1:11434";

  setOllamaBase(url: string) {
    this.ollamaBase = url.replace(/\/$/, "");
  }

  async *streamChat(params: {
    provider: ProviderId;
    model: string;
    messages: ChatMsg[];
  }): AsyncGenerator<StreamChunk> {
    const { provider, model, messages } = params;

    if (provider === "openai") {
      const key = await getSecret("openai_api_key");
      if (!key) throw new Error("OpenAI API key not set");
      const client = new OpenAI({ apiKey: key });
      const sys = messages.filter((m) => m.role === "system");
      const rest = messages.filter((m) => m.role !== "system");
      const stream = await client.chat.completions.create({
        model,
        messages: [
          ...sys.map((m) => ({ role: "system" as const, content: m.content })),
          ...rest.map((m) => ({
            role: m.role as "user" | "assistant",
            content: m.content,
          })),
        ],
        stream: true,
        stream_options: { include_usage: true },
      });
      let inTok = 0,
        outTok = 0;
      for await (const part of stream) {
        const c = part.choices[0]?.delta?.content;
        if (c) yield { type: "delta", delta: c };
        const u = part.usage;
        if (u) {
          inTok = u.prompt_tokens ?? inTok;
          outTok = u.completion_tokens ?? outTok;
        }
      }
      yield {
        type: "usage",
        usage: {
          inputTokens: inTok,
          outputTokens: outTok,
          estimatedCostUsd: estimateCost(model, inTok, outTok),
        },
      };
      yield { type: "done" };
      return;
    }

    if (provider === "anthropic") {
      const key = await getSecret("anthropic_api_key");
      if (!key) throw new Error("Anthropic API key not set");
      const client = new Anthropic({ apiKey: key });
      const sys = messages.find((m) => m.role === "system")?.content ?? "";
      const rest = messages.filter((m) => m.role !== "system");
      const stream = client.messages.stream({
        model,
        max_tokens: 8192,
        system: sys,
        messages: rest.map((m) => ({
          role: m.role as "user" | "assistant",
          content: m.content,
        })),
      });
      for await (const ev of stream) {
        if (ev.type === "content_block_delta" && ev.delta.type === "text_delta") {
          yield { type: "delta", delta: ev.delta.text };
        }
      }
      const final = await stream.finalMessage();
      const inTok = final.usage.input_tokens;
      const outTok = final.usage.output_tokens;
      yield {
        type: "usage",
        usage: {
          inputTokens: inTok,
          outputTokens: outTok,
          estimatedCostUsd: estimateCost(model, inTok, outTok),
        },
      };
      yield { type: "done" };
      return;
    }

    const res = await fetch(`${this.ollamaBase}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        messages: messages.map((m) => ({
          role: m.role,
          content: m.content,
        })),
        stream: true,
      }),
    });
    if (!res.ok) {
      const t = await res.text();
      throw new Error(`Ollama: ${t}`);
    }
    const reader = res.body!.getReader();
    const dec = new TextDecoder();
    let buf = "";
    let inTok = 0,
      outTok = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const lines = buf.split("\n");
      buf = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.trim()) continue;
        const j = JSON.parse(line) as {
          message?: { content?: string };
          eval_count?: number;
          prompt_eval_count?: number;
        };
        const piece = j.message?.content;
        if (piece) yield { type: "delta", delta: piece };
        if (j.prompt_eval_count) inTok = j.prompt_eval_count;
        if (j.eval_count) outTok = j.eval_count;
      }
    }
    yield {
      type: "usage",
      usage: { inputTokens: inTok, outputTokens: outTok, estimatedCostUsd: 0 },
    };
    yield { type: "done" };
  }

  async completeText(params: {
    provider: ProviderId;
    model: string;
    messages: ChatMsg[];
  }): Promise<{ text: string; usage: { inputTokens: number; outputTokens: number; estimatedCostUsd?: number } }> {
    let text = "";
    let usage = { inputTokens: 0, outputTokens: 0, estimatedCostUsd: undefined as number | undefined };
    for await (const chunk of this.streamChat(params)) {
      if (chunk.type === "delta" && chunk.delta) text += chunk.delta;
      if (chunk.type === "usage" && chunk.usage) {
        usage = {
          inputTokens: chunk.usage.inputTokens,
          outputTokens: chunk.usage.outputTokens,
          estimatedCostUsd: chunk.usage.estimatedCostUsd,
        };
      }
    }
    return { text, usage };
  }
}

export const aiProviderManager = new AIProviderManager();
