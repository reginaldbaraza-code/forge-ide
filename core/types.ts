/** Shared contracts between Forge UI and local API */

export type AIProviderId = "openai" | "anthropic" | "ollama";

export interface ModelDescriptor {
  id: string;
  label: string;
  provider: AIProviderId;
  /** Estimated USD per 1M input tokens (for display; user can override) */
  inputPricePerMillion?: number;
  /** Estimated USD per 1M output tokens */
  outputPricePerMillion?: number;
  contextWindow?: number;
  supportsTools?: boolean;
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd?: number;
}

export interface ChatMessage {
  id: string;
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  name?: string;
  toolCallId?: string;
  createdAt: number;
}

export type ChatMode = "ask" | "debug" | "refactor" | "generate";

export interface IndexChunk {
  id: string;
  path: string;
  startLine: number;
  endLine: number;
  symbol?: string;
  content: string;
  hash: string;
}

export interface SemanticHit {
  chunkId: string;
  path: string;
  startLine: number;
  endLine: number;
  score: number;
  snippet: string;
}

export interface AgentStep {
  id: string;
  kind: "reasoning" | "tool_call" | "tool_result" | "approval" | "error";
  title: string;
  detail?: string;
  toolName?: string;
  status: "pending" | "running" | "done" | "skipped" | "failed";
  requiresApproval?: boolean;
  approvalToken?: string;
}

export interface PromptPreset {
  id: string;
  name: string;
  systemPrompt: string;
  agentInstructions: string;
  updatedAt: number;
}

export interface CustomAction {
  id: string;
  name: string;
  command: string;
  cwd?: string;
  shell?: boolean;
}

export interface PluginToolDefinition {
  id: string;
  name: string;
  description: string;
  /** argv template; {workspace} replaced */
  command: string;
}
