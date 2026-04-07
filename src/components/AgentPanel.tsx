import { useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Play, ShieldCheck, ShieldX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { api } from "@/lib/api";

interface Props {
  provider: "openai" | "anthropic" | "ollama";
  model: string;
}

interface TimelineItem {
  id: string;
  title: string;
  detail?: string;
  kind: string;
}

export function AgentPanel({ provider, model }: Props) {
  const [goal, setGoal] = useState("");
  const [running, setRunning] = useState(false);
  const [timeline, setTimeline] = useState<TimelineItem[]>([]);
  const [pendingToken, setPendingToken] = useState<string | null>(null);
  const [pendingPrompt, setPendingPrompt] = useState<string | null>(null);
  const wsRef = useRef<WebSocket | null>(null);

  function start() {
    const g = goal.trim();
    if (!g) return;
    setRunning(true);
    setTimeline([]);
    setPendingToken(null);
    const ws = new WebSocket(api.wsAgentUrl());
    wsRef.current = ws;
    ws.onopen = () => {
      ws.send(
        JSON.stringify({
          type: "start",
          goal: g,
          provider,
          model,
          requireApproval: true,
        }),
      );
    };
    ws.onmessage = (ev) => {
      const data = JSON.parse(String(ev.data)) as {
        type: string;
        step?: { id: string; title: string; detail?: string };
        token?: string;
        prompt?: string;
      };
      if (data.type === "approval" && data.token) {
        setPendingToken(data.token);
        setPendingPrompt(data.prompt ?? "");
        return;
      }
      if (data.type === "step" && data.step) {
        setTimeline((t) => [
          ...t,
          {
            id: data.step!.id,
            title: data.step!.title,
            detail: data.step!.detail,
            kind: data.type,
          },
        ]);
      }
      if (data.type === "tool" && data.step) {
        setTimeline((t) => [
          ...t,
          {
            id: data.step!.id + "-t",
            title: data.step!.title,
            detail: data.step!.detail,
            kind: "tool",
          },
        ]);
      }
      if (data.type === "done" || data.type === "error") {
        setRunning(false);
        if (data.step) {
          const st = data.step;
          setTimeline((t) => [
            ...t,
            {
              id: "end",
              title: data.type === "done" ? "Done" : "Error",
              detail: st.detail,
              kind: data.type,
            },
          ]);
        }
        ws.close();
      }
    };
    ws.onerror = () => {
      setRunning(false);
      setTimeline((t) => [
        ...t,
        { id: "err", title: "WebSocket error", kind: "error" },
      ]);
    };
  }

  function approve(ok: boolean) {
    const ws = wsRef.current;
    const t = pendingToken;
    if (!ws || ws.readyState !== WebSocket.OPEN || !t) return;
    ws.send(JSON.stringify({ type: "approve", token: t, approve: ok }));
    setPendingToken(null);
    setPendingPrompt(null);
  }

  return (
    <div className="flex h-full flex-col border-l border-border bg-forge-surface/80">
      <div className="border-b border-border p-2">
        <p className="mb-2 text-xs text-muted-foreground">
          Multi-step agent with approvals for writes and shell. Uses JSON tool protocol.
        </p>
        <div className="flex gap-2">
          <Input
            placeholder="Agent goal…"
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
            disabled={running}
            className="flex-1"
          />
          <Button size="sm" onClick={start} disabled={running || !goal.trim()}>
            <Play className="mr-1 h-3.5 w-3.5" />
            Run
          </Button>
        </div>
      </div>

      <AnimatePresence>
        {pendingToken && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            className="border-b border-amber-500/40 bg-amber-500/10 px-3 py-2"
          >
            <p className="mb-2 text-xs font-medium text-amber-200">Approval required</p>
            <pre className="mb-2 max-h-24 overflow-auto text-[11px] text-muted-foreground">
              {pendingPrompt}
            </pre>
            <div className="flex gap-2">
              <Button size="sm" variant="default" onClick={() => approve(true)}>
                <ShieldCheck className="mr-1 h-3.5 w-3.5" />
                Allow
              </Button>
              <Button size="sm" variant="outline" onClick={() => approve(false)}>
                <ShieldX className="mr-1 h-3.5 w-3.5" />
                Deny
              </Button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <ScrollArea className="flex-1">
        <div className="space-y-2 p-3">
          {timeline.map((item) => (
            <motion.div
              key={item.id}
              initial={{ opacity: 0, x: -6 }}
              animate={{ opacity: 1, x: 0 }}
              className="rounded-md border border-border/50 bg-card/50 px-2 py-1.5 text-xs"
            >
              <div className="font-medium text-forge-cyan">{item.title}</div>
              {item.detail && (
                <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap text-[11px] text-muted-foreground">
                  {item.detail}
                </pre>
              )}
            </motion.div>
          ))}
        </div>
      </ScrollArea>
    </div>
  );
}
