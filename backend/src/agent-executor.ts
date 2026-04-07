import { randomUUID } from "node:crypto";
import { aiProviderManager, type ProviderId } from "./ai-provider-manager.js";
import {
  runTool,
  TOOL_MANUAL,
  type ToolContext,
  type ToolName,
} from "./agent-tools.js";

export interface AgentEvent {
  type: "step" | "assistant" | "tool" | "approval" | "done" | "error";
  step?: {
    id: string;
    title: string;
    detail?: string;
    status: string;
  };
  /** Client replies with { type: "approve", token, approve: boolean } */
  token?: string;
  prompt?: string;
}

function parseJsonAction(
  text: string,
): { tool: ToolName | "done"; args: Record<string, unknown>; thought?: string } | null {
  const trimmed = text.trim();
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    const j = JSON.parse(trimmed.slice(start, end + 1)) as {
      tool?: string;
      args?: Record<string, unknown>;
      thought?: string;
    };
    if (!j.tool) return null;
    if (j.tool === "done") {
      return { tool: "done", args: j.args ?? {}, thought: j.thought };
    }
    return {
      tool: j.tool as ToolName,
      args: j.args ?? {},
      thought: j.thought,
    };
  } catch {
    return null;
  }
}

export async function runAgentSession(params: {
  goal: string;
  provider: ProviderId;
  model: string;
  context: ToolContext;
  systemPrompt?: string;
  requireApproval: boolean;
  maxSteps: number;
  send: (ev: AgentEvent) => void | Promise<void>;
  waitApproval: (token: string, detail: string) => Promise<boolean>;
}): Promise<void> {
  const {
    goal,
    provider,
    model,
    context,
    systemPrompt,
    requireApproval,
    maxSteps,
    send,
    waitApproval,
  } = params;

  const sys =
    (systemPrompt ? systemPrompt + "\n\n" : "") +
    TOOL_MANUAL +
    "\nWorkspace root: " +
    context.workspaceRoot;

  const messages: { role: "system" | "user" | "assistant"; content: string }[] =
    [
      { role: "system", content: sys },
      { role: "user", content: `Goal: ${goal}` },
    ];

  for (let step = 0; step < maxSteps; step++) {
    const stepId = randomUUID();
    await send({
      type: "step",
      step: {
        id: stepId,
        title: `Step ${step + 1}`,
        detail: "Calling model…",
        status: "running",
      },
    });

    let assistantText = "";
    try {
      const result = await aiProviderManager.completeText({
        provider,
        model,
        messages,
      });
      assistantText = result.text;
    } catch (e) {
      await send({
        type: "error",
        step: {
          id: stepId,
          title: "Model error",
          detail: String(e),
          status: "failed",
        },
      });
      return;
    }

    await send({
      type: "assistant",
      step: {
        id: stepId,
        title: "Model",
        detail: assistantText.slice(0, 2000),
        status: "done",
      },
    });

    const action = parseJsonAction(assistantText);
    if (!action) {
      await send({
        type: "error",
        step: {
          id: stepId,
          title: "Parse error",
          detail: "Model did not return valid JSON tool call",
          status: "failed",
        },
      });
      return;
    }

    if (action.tool === "done") {
      await send({
        type: "done",
        step: {
          id: stepId,
          title: "Completed",
          detail: String(action.args.summary ?? ""),
          status: "done",
        },
      });
      return;
    }

    const approvalToken = randomUUID();

    const toolResult = await runTool(action.tool, action.args, context, {
      requireApproval,
      approve: requireApproval
        ? async (detail: string) => {
            await send({
              type: "approval",
              token: approvalToken,
              prompt: detail,
            });
            return waitApproval(approvalToken, detail);
          }
        : undefined,
    });

    await send({
      type: "tool",
      step: {
        id: stepId,
        title: `Tool ${action.tool}`,
        detail: toolResult.slice(0, 4000),
        status: "done",
      },
    });

    messages.push({ role: "assistant", content: assistantText });
    messages.push({
      role: "user",
      content: `Tool result (${action.tool}):\n${toolResult}`,
    });
  }

  await send({
    type: "error",
    step: {
      id: randomUUID(),
      title: "Max steps",
      detail: "Stopped after maximum steps",
      status: "failed",
    },
  });
}
