import { useRef, useState } from "react";
import { motion } from "framer-motion";
import { Send, Bot } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { api } from "@/lib/api";
import type { ChatMode } from "@core/types";
import { cn } from "@/lib/utils";

interface Props {
  provider: "openai" | "anthropic" | "ollama";
  model: string;
}

export function ChatPanel({ provider, model }: Props) {
  const [mode, setMode] = useState<ChatMode>("ask");
  const [input, setInput] = useState("");
  const [messages, setMessages] = useState<
    { role: "user" | "assistant"; content: string }[]
  >([]);
  const [streaming, setStreaming] = useState("");
  const [usage, setUsage] = useState<{
    inputTokens: number;
    outputTokens: number;
    estimatedCostUsd?: number;
  } | null>(null);
  const cancelRef = useRef<{ cancel: () => void } | null>(null);
  const accRef = useRef("");

  function send() {
    const text = input.trim();
    if (!text) return;
    setInput("");
    const nextMessages = [...messages, { role: "user" as const, content: text }];
    setMessages(nextMessages);
    setStreaming("");
    accRef.current = "";
    setUsage(null);
    cancelRef.current?.cancel();
    cancelRef.current = api.streamChat(
      {
        provider,
        model,
        mode,
        messages: nextMessages.map(({ role, content }) => ({ role, content })),
      },
      (delta) => {
        accRef.current += delta;
        setStreaming(accRef.current);
      },
      (u) => setUsage(u),
      () => {
        const final = accRef.current;
        if (final) {
          setMessages((m) => [...m, { role: "assistant", content: final }]);
        }
        accRef.current = "";
        setStreaming("");
      },
    );
  }

  return (
    <div className="flex h-full flex-col border-l border-border bg-card/40">
      <Tabs value={mode} onValueChange={(v) => setMode(v as ChatMode)} className="px-2 pt-2">
        <TabsList className="w-full justify-start">
          <TabsTrigger value="ask">Ask</TabsTrigger>
          <TabsTrigger value="debug">Debug</TabsTrigger>
          <TabsTrigger value="refactor">Refactor</TabsTrigger>
          <TabsTrigger value="generate">Generate</TabsTrigger>
        </TabsList>
      </Tabs>

      <ScrollArea className="flex-1 px-3">
        <div className="space-y-3 py-3 pr-3">
          {messages.length === 0 && !streaming && (
            <p className="text-sm text-muted-foreground">
              Chat uses your indexed workspace as retrieval context when available.
            </p>
          )}
          {messages.map((msg, i) => (
            <motion.div
              key={i}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              className={cn(
                "rounded-lg px-3 py-2 text-sm",
                msg.role === "user"
                  ? "ml-6 bg-secondary/80 text-foreground"
                  : "mr-4 border border-border/60 bg-forge-elevated/90 text-foreground",
              )}
            >
              {msg.role === "assistant" && (
                <Bot className="mb-1 inline h-3.5 w-3.5 text-forge-cyan" />
              )}
              <div className="max-w-none whitespace-pre-wrap text-sm leading-relaxed">
                {msg.content}
              </div>
            </motion.div>
          ))}
          {streaming && (
            <div className="mr-4 rounded-lg border border-forge-cyan/30 bg-forge-elevated/90 px-3 py-2 text-sm">
              <Bot className="mb-1 inline h-3.5 w-3.5 text-forge-cyan" />
              <div className="whitespace-pre-wrap">{streaming}</div>
            </div>
          )}
        </div>
      </ScrollArea>

      {usage && (
        <div className="border-t border-border px-3 py-1.5 font-mono text-[11px] text-muted-foreground">
          in {usage.inputTokens} · out {usage.outputTokens}
          {usage.estimatedCostUsd != null &&
            ` · ~$${usage.estimatedCostUsd.toFixed(4)}`}
        </div>
      )}

      <div className="flex gap-2 border-t border-border p-2">
        <Input
          placeholder="Message…"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && !e.shiftKey && send()}
          className="flex-1"
        />
        <Button size="icon" onClick={send} disabled={!input.trim()}>
          <Send className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}
