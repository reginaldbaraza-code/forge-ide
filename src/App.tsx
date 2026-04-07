import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Editor, { type OnMount } from "@monaco-editor/react";
import * as monaco from "monaco-editor";
import { motion } from "framer-motion";
import {
  FolderOpen,
  RefreshCw,
  Settings,
  PanelRight,
  Sparkles,
  Command as CommandIcon,
} from "lucide-react";
import { toast } from "sonner";
import { Toaster } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ChatPanel } from "@/components/ChatPanel";
import { AgentPanel } from "@/components/AgentPanel";
import { CommandPalette, type PaletteAction } from "@/components/CommandPalette";
import { SettingsDialog } from "@/components/SettingsDialog";
import { InlineAiBar } from "@/components/InlineAiBar";
import { api } from "@/lib/api";
import { pickWorkspaceFolder } from "@/lib/platform";
import type { ModelDescriptor } from "@core/types";

export default function App() {
  const [workspace, setWorkspace] = useState<string | null>(null);
  const [filePath, setFilePath] = useState("README.md");
  const [content, setContent] = useState("");
  const [dirty, setDirty] = useState(false);
  const [models, setModels] = useState<ModelDescriptor[]>([]);
  const [modelId, setModelId] = useState("gpt-4o-mini");
  const [indexInfo, setIndexInfo] = useState<{
    chunkCount: number;
    lastIndexedAt: number | null;
  }>({ chunkCount: 0, lastIndexedAt: null });
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [promptOpen, setPromptOpen] = useState(false);
  const [systemPrompt, setSystemPrompt] = useState(
    "You are Forge, a concise coding assistant.",
  );
  const [agentInstructions, setAgentInstructions] = useState(
    "Prefer small, testable changes. Explain tradeoffs briefly.",
  );
  const [rightTab, setRightTab] = useState<"chat" | "agent">("chat");
  const [rightCollapsed, setRightCollapsed] = useState(false);
  const [selection, setSelection] = useState<string | null>(null);
  const [inlineOpen, setInlineOpen] = useState(false);
  const [backendOk, setBackendOk] = useState<boolean | null>(null);
  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);

  const selectedModel = useMemo(
    () => models.find((m) => m.id === modelId) ?? models[0],
    [models, modelId],
  );

  const provider = (selectedModel?.provider ??
    "openai") as "openai" | "anthropic" | "ollama";

  const loadFile = useCallback(async (path: string) => {
    try {
      const { content: c } = await api.readFile(path);
      setContent(c);
      setDirty(false);
    } catch (e) {
      toast.error(`Could not read ${path}: ${String(e)}`);
    }
  }, []);

  useEffect(() => {
    void (async () => {
      try {
        await api.health();
        setBackendOk(true);
      } catch {
        setBackendOk(false);
      }
    })();
  }, []);

  useEffect(() => {
    void (async () => {
      try {
        const { models: m } = await api.listModels();
        setModels(m);
      } catch {
        /* ignore */
      }
    })();
  }, []);

  useEffect(() => {
    if (!workspace || !filePath) return;
    void loadFile(filePath);
  }, [workspace, filePath, loadFile]);

  useEffect(() => {
    const id = window.setInterval(() => {
      void api.indexStatus().then((s) => {
        setIndexInfo({ chunkCount: s.chunkCount, lastIndexedAt: s.lastIndexedAt });
      });
    }, 8000);
    return () => window.clearInterval(id);
  }, [workspace]);

  const onEditorMount: OnMount = (ed) => {
    editorRef.current = ed;
    ed.onDidChangeCursorSelection(() => {
      const model = ed.getModel();
      const range = ed.getSelection();
      if (!model || !range) return;
      const text = model.getValueInRange(range);
      setSelection(text.trim().length > 1 ? text : null);
    });
    ed.addAction({
      id: "forge-inline-ai",
      label: "Forge: Edit with AI",
      keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.KeyL],
      run: () => setInlineOpen(true),
    });
  };

  async function openWorkspace() {
    const dir = await pickWorkspaceFolder();
    if (!dir) return;
    try {
      await api.setWorkspace(dir);
      setWorkspace(dir);
      toast.success(`Workspace: ${dir}`);
      await api.indexStart({ incremental: false });
      toast.message("Indexing started — embeddings run in background");
      const s = await api.indexStatus();
      setIndexInfo({ chunkCount: s.chunkCount, lastIndexedAt: s.lastIndexedAt });
    } catch (e) {
      toast.error(String(e));
    }
  }

  async function saveFile() {
    if (!workspace) return;
    try {
      await api.writeFile(filePath, content);
      setDirty(false);
      toast.success("Saved");
    } catch (e) {
      toast.error(String(e));
    }
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "s") {
        e.preventDefault();
        void saveFile();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [workspace, filePath, content]);

  function onPaletteAction(a: PaletteAction) {
    if (a.id === "open-workspace") void openWorkspace();
    if (a.id === "open-file") {
      setFilePath(a.path);
      setInlineOpen(false);
    }
    if (a.id === "index-repo") {
      void api
        .indexStart({ incremental: true })
        .then(() => toast.message("Incremental index started"))
        .catch((e) => toast.error(String(e)));
    }
    if (a.id === "settings") setSettingsOpen(true);
    if (a.id === "agent-focus") {
      setRightCollapsed(false);
      setRightTab("agent");
    }
    if (a.id === "nl") {
      setRightCollapsed(false);
      setRightTab("chat");
      toast.message(`Palette NL: ${a.text} — paste into chat to run`);
    }
  }

  return (
    <div className="flex h-screen flex-col bg-background text-foreground">
      <Toaster theme="dark" position="bottom-right" />
      <header className="flex h-11 shrink-0 items-center gap-2 border-b border-border bg-forge-elevated/90 px-3">
        <span className="font-semibold tracking-tight text-forge-cyan">Forge</span>
        <span className="text-muted-foreground">·</span>
        <span className="max-w-[200px] truncate text-xs text-muted-foreground">
          {workspace ?? "No workspace"}
        </span>
        <div className="flex-1" />
        {backendOk === false && (
          <span className="text-xs text-amber-400">
            Backend offline — run{" "}
            <code className="rounded bg-secondary px-1">npm run dev:api</code>
          </span>
        )}
        <select
          className="h-8 max-w-[200px] rounded-md border border-border bg-secondary/60 px-2 text-xs"
          value={modelId}
          onChange={(e) => setModelId(e.target.value)}
        >
          {models.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </select>
        <Button variant="outline" size="sm" onClick={() => setPaletteOpen(true)}>
          <CommandIcon className="mr-1 h-3.5 w-3.5" />
          Palette
        </Button>
        <Button variant="outline" size="sm" onClick={() => void openWorkspace()}>
          <FolderOpen className="mr-1 h-3.5 w-3.5" />
          Open
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={() =>
            void api
              .indexStart({ incremental: true })
              .then(() => toast.success("Indexing"))
              .catch((e) => toast.error(String(e)))
          }
        >
          <RefreshCw className="mr-1 h-3.5 w-3.5" />
          Index
        </Button>
        <Button variant="ghost" size="sm" onClick={() => setSettingsOpen(true)}>
          <Settings className="h-4 w-4" />
        </Button>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setPromptOpen(true)}
          title="Prompt editor"
        >
          Prompts
        </Button>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setRightCollapsed((c) => !c)}
          title="Toggle side panel"
        >
          <PanelRight className="h-4 w-4" />
        </Button>
      </header>

      <div className="flex min-h-0 flex-1">
        <motion.div
          className="relative flex min-w-0 flex-1 flex-col border-r border-border"
          layout
        >
          <div className="flex items-center gap-2 border-b border-border px-2 py-1 text-xs text-muted-foreground">
            <input
              className="flex-1 bg-transparent text-xs outline-none"
              value={filePath}
              onChange={(e) => setFilePath(e.target.value)}
              placeholder="relative/path.ts"
            />
            {dirty && <span className="text-amber-400">●</span>}
            <span>
              {indexInfo.chunkCount} chunks indexed
              {indexInfo.lastIndexedAt
                ? ` · ${new Date(indexInfo.lastIndexedAt).toLocaleString()}`
                : ""}
            </span>
            <Button
              variant="ghost"
              size="sm"
              className="h-7 text-xs"
              disabled={!selection}
              onClick={() => setInlineOpen(true)}
            >
              <Sparkles className="mr-1 h-3 w-3" />
              Edit with AI
            </Button>
          </div>
          <div className="monaco-surface relative min-h-0 flex-1">
            <Editor
              height="100%"
              theme="vs-dark"
              path={filePath}
              defaultLanguage="typescript"
              value={content}
              onMount={onEditorMount}
              onChange={(v) => {
                setContent(v ?? "");
                setDirty(true);
              }}
              options={{
                minimap: { enabled: true },
                fontSize: 13,
                fontFamily: "JetBrains Mono, Menlo, monospace",
                scrollBeyondLastLine: false,
                wordWrap: "on",
              }}
            />
            {inlineOpen && selection && (
              <InlineAiBar
                path={filePath}
                provider={provider}
                model={modelId}
                selection={selection}
                onApply={(replacement) => {
                  const ed = editorRef.current;
                  const model = ed?.getModel();
                  const range = ed?.getSelection();
                  if (ed && model && range && !range.isEmpty()) {
                    ed.executeEdits("forge-inline", [
                      { range, text: replacement, forceMoveMarkers: true },
                    ]);
                    setContent(model.getValue());
                  } else {
                    setContent((c) => c.replace(selection, replacement));
                  }
                  setDirty(true);
                  setInlineOpen(false);
                  toast.success("Applied inline edit");
                }}
                onClose={() => setInlineOpen(false)}
              />
            )}
          </div>
        </motion.div>

        {!rightCollapsed && (
          <motion.aside
            initial={{ width: 0, opacity: 0 }}
            animate={{ width: 400, opacity: 1 }}
            className="flex w-[400px] shrink-0 flex-col border-l border-border bg-card/30"
          >
            <Tabs
              value={rightTab}
              onValueChange={(v) => setRightTab(v as "chat" | "agent")}
              className="flex h-full flex-col"
            >
              <TabsList className="mx-2 mt-2 w-auto justify-start rounded-lg">
                <TabsTrigger value="chat">Chat</TabsTrigger>
                <TabsTrigger value="agent">Agent</TabsTrigger>
              </TabsList>
              <TabsContent value="chat" className="mt-0 flex-1 overflow-hidden data-[state=inactive]:hidden">
                <ChatPanel provider={provider} model={modelId} />
              </TabsContent>
              <TabsContent value="agent" className="mt-0 flex-1 overflow-hidden data-[state=inactive]:hidden">
                <AgentPanel provider={provider} model={modelId} />
              </TabsContent>
            </Tabs>
          </motion.aside>
        )}
      </div>

      <CommandPalette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        onAction={onPaletteAction}
      />
      <SettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} />

      <Dialog open={promptOpen} onOpenChange={setPromptOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Prompt presets</DialogTitle>
          </DialogHeader>
          <div className="space-y-2 text-sm">
            <p className="text-xs text-muted-foreground">
              Stored in localStorage; wire to chat/agent in future builds.
            </p>
            <label className="text-xs text-muted-foreground">System prompt</label>
            <textarea
              className="min-h-[100px] w-full rounded-md border border-border bg-secondary/40 p-2 font-mono text-xs"
              value={systemPrompt}
              onChange={(e) => setSystemPrompt(e.target.value)}
            />
            <label className="text-xs text-muted-foreground">Agent instructions</label>
            <textarea
              className="min-h-[80px] w-full rounded-md border border-border bg-secondary/40 p-2 font-mono text-xs"
              value={agentInstructions}
              onChange={(e) => setAgentInstructions(e.target.value)}
            />
            <Button
              onClick={() => {
                localStorage.setItem(
                  "forge_prompts",
                  JSON.stringify({ systemPrompt, agentInstructions }),
                );
                toast.success("Saved locally");
                setPromptOpen(false);
              }}
            >
              Save locally
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
