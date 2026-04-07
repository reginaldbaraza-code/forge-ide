import { useEffect, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { toast } from "sonner";

interface Props {
  open: boolean;
  onOpenChange: (v: boolean) => void;
}

export function SettingsDialog({ open, onOpenChange }: Props) {
  const [openai, setOpenai] = useState("");
  const [anthropic, setAnthropic] = useState("");
  const [ollama, setOllama] = useState("http://127.0.0.1:11434");
  const [embed, setEmbed] = useState<"openai" | "ollama">("openai");

  useEffect(() => {
    if (!open) return;
    void (async () => {
      try {
        const s = await api.getSettings();
        setOllama(s.ollamaBase ?? ollama);
        setEmbed((s.embedBackend as "openai" | "ollama") ?? "openai");
      } catch {
        /* ignore */
      }
    })();
  }, [open]);

  async function saveKeys() {
    try {
      if (openai)
        await api.storeSecret("forge-ide", "openai_api_key", openai);
      if (anthropic)
        await api.storeSecret("forge-ide", "anthropic_api_key", anthropic);
      await api.saveSettings({ embedBackend: embed, ollamaBase: ollama });
      toast.success("Saved to macOS Keychain (API keys) and ~/.forge-ide/settings.json");
      setOpenai("");
      setAnthropic("");
      onOpenChange(false);
    } catch (e) {
      toast.error(String(e));
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>API keys & indexing</DialogTitle>
        </DialogHeader>
        <div className="space-y-3 text-sm">
          <p className="text-muted-foreground">
            Keys are stored with the Node backend via macOS Keychain (keytar). Nothing is sent to Forge servers.
          </p>
          <div>
            <label className="text-xs text-muted-foreground">OpenAI API key</label>
            <Input
              type="password"
              autoComplete="off"
              placeholder="sk-…"
              value={openai}
              onChange={(e) => setOpenai(e.target.value)}
            />
          </div>
          <div>
            <label className="text-xs text-muted-foreground">Anthropic API key</label>
            <Input
              type="password"
              autoComplete="off"
              placeholder="sk-ant-…"
              value={anthropic}
              onChange={(e) => setAnthropic(e.target.value)}
            />
          </div>
          <div>
            <label className="text-xs text-muted-foreground">Ollama base URL</label>
            <Input value={ollama} onChange={(e) => setOllama(e.target.value)} />
          </div>
          <div>
            <label className="text-xs text-muted-foreground">Embedding backend</label>
            <select
              className="mt-1 flex h-9 w-full rounded-md border border-input bg-secondary/40 px-2 text-sm"
              value={embed}
              onChange={(e) => setEmbed(e.target.value as "openai" | "ollama")}
            >
              <option value="openai">OpenAI text-embedding-3-small</option>
              <option value="ollama">Ollama (nomic-embed-text)</option>
            </select>
          </div>
          <Button className="w-full" onClick={() => void saveKeys()}>
            Save
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
