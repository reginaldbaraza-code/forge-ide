import { useState } from "react";
import { motion } from "framer-motion";
import { Check, X, Wand2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { diffLines } from "diff";

interface Props {
  path: string;
  provider: "openai" | "anthropic" | "ollama";
  model: string;
  selection: string;
  language?: string;
  onApply: (newText: string) => void;
  onClose: () => void;
}

export function InlineAiBar({
  path,
  provider,
  model,
  selection,
  language,
  onApply,
  onClose,
}: Props) {
  const [instruction, setInstruction] = useState("");
  const [preview, setPreview] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [usage, setUsage] = useState<string | null>(null);

  async function run() {
    if (!instruction.trim()) return;
    setLoading(true);
    setPreview(null);
    setUsage(null);
    try {
      const res = await api.inlineEdit({
        model,
        provider,
        instruction: instruction.trim(),
        selection,
        path,
        language,
      });
      setPreview(res.suggestion);
      const u = res.usage;
      setUsage(
        `tokens in ${u.inputTokens} · out ${u.outputTokens}` +
          (u.estimatedCostUsd != null
            ? ` · ~$${u.estimatedCostUsd.toFixed(4)}`
            : ""),
      );
    } catch (e) {
      setPreview(`Error: ${String(e)}`);
    } finally {
      setLoading(false);
    }
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      className="absolute bottom-4 left-1/2 z-20 w-[min(560px,90vw)] -translate-x-1/2 rounded-lg border border-forge-cyan/40 bg-forge-elevated/95 p-3 shadow-xl backdrop-blur"
    >
      <div className="mb-2 flex items-center gap-2 text-xs font-medium text-forge-cyan">
        <Wand2 className="h-3.5 w-3.5" />
        Edit with AI
      </div>
      <div className="flex gap-2">
        <Input
          placeholder="Instruction…"
          value={instruction}
          onChange={(e) => setInstruction(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && run()}
          className="flex-1"
        />
        <Button size="sm" onClick={() => void run()} disabled={loading}>
          {loading ? "…" : "Run"}
        </Button>
        <Button size="sm" variant="ghost" onClick={onClose}>
          <X className="h-4 w-4" />
        </Button>
      </div>
      {preview && !preview.startsWith("Error:") && (
        <div className="mt-3 max-h-48 overflow-auto rounded border border-border bg-background/80 p-2 font-mono text-[11px]">
          <pre className="whitespace-pre-wrap">
            {diffLines(selection, preview)
              .map((part, i) => (
                <span
                  key={i}
                  className={
                    part.added
                      ? "bg-emerald-500/25"
                      : part.removed
                        ? "bg-red-500/25"
                        : ""
                  }
                >
                  {part.value}
                </span>
              ))}
          </pre>
        </div>
      )}
      {preview?.startsWith("Error:") && (
        <p className="mt-2 text-xs text-destructive">{preview}</p>
      )}
      {usage && <p className="mt-2 font-mono text-[10px] text-muted-foreground">{usage}</p>}
      {preview && !preview.startsWith("Error:") && (
        <div className="mt-2 flex justify-end gap-2">
          <Button size="sm" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button size="sm" onClick={() => onApply(preview)}>
            <Check className="mr-1 h-3.5 w-3.5" />
            Apply
          </Button>
        </div>
      )}
    </motion.div>
  );
}
