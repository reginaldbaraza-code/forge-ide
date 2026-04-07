import { useEffect, useState } from "react";
import { Command } from "cmdk";
import { motion, AnimatePresence } from "framer-motion";
import {
  FolderOpen,
  FileCode,
  Sparkles,
  Terminal,
  Settings,
  Search,
} from "lucide-react";
import { cn } from "@/lib/utils";

export type PaletteAction =
  | { id: "open-workspace" }
  | { id: "open-file"; path: string }
  | { id: "index-repo" }
  | { id: "settings" }
  | { id: "agent-focus" }
  | { id: "nl"; text: string };

interface Props {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onAction: (a: PaletteAction) => void;
}

export function CommandPalette({ open, onOpenChange, onAction }: Props) {
  const [nl, setNl] = useState("");

  useEffect(() => {
    if (!open) setNl("");
  }, [open]);

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        onOpenChange(!open);
      }
    };
    window.addEventListener("keydown", down);
    return () => window.removeEventListener("keydown", down);
  }, [open, onOpenChange]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-[100] flex items-start justify-center pt-[15vh] px-4"
        >
          <button
            type="button"
            className="absolute inset-0 bg-black/60 backdrop-blur-sm"
            aria-label="Close palette"
            onClick={() => onOpenChange(false)}
          />
          <motion.div
            initial={{ opacity: 0, y: -8, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8 }}
            className="relative z-10 w-full max-w-xl overflow-hidden rounded-xl border border-border bg-card shadow-2xl"
          >
            <Command
              className="rounded-xl"
              shouldFilter
              onKeyDown={(e) => {
                if (e.key === "Enter" && nl.trim()) {
                  e.preventDefault();
                  onAction({ id: "nl", text: nl.trim() });
                  onOpenChange(false);
                }
              }}
            >
              <div className="flex items-center gap-2 border-b border-border px-3">
                <Search className="h-4 w-4 shrink-0 text-muted-foreground" />
                <Command.Input
                  placeholder="Commands or natural language…"
                  value={nl}
                  onValueChange={setNl}
                  className="flex h-12 w-full bg-transparent py-3 text-sm outline-none placeholder:text-muted-foreground"
                />
              </div>
              <Command.List className="max-h-72 overflow-y-auto p-2">
                <Command.Empty className="py-6 text-center text-sm text-muted-foreground">
                  No matches. Press Enter to run as AI command.
                </Command.Empty>
                <Command.Group heading="Workspace" className="text-xs text-muted-foreground px-2 py-1.5">
                  <Command.Item
                    className={cn(
                      "flex cursor-pointer items-center gap-2 rounded-md px-2 py-2 text-sm aria-selected:bg-secondary",
                    )}
                    onSelect={() => {
                      onAction({ id: "open-workspace" });
                      onOpenChange(false);
                    }}
                  >
                    <FolderOpen className="h-4 w-4" />
                    Open workspace folder
                  </Command.Item>
                  <Command.Item
                    className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-2 text-sm aria-selected:bg-secondary"
                    onSelect={() => {
                      const path = window.prompt("Relative file path from workspace");
                      if (path) {
                        onAction({ id: "open-file", path });
                        onOpenChange(false);
                      }
                    }}
                  >
                    <FileCode className="h-4 w-4" />
                    Open file by path…
                  </Command.Item>
                  <Command.Item
                    className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-2 text-sm aria-selected:bg-secondary"
                    onSelect={() => {
                      onAction({ id: "index-repo" });
                      onOpenChange(false);
                    }}
                  >
                    <Sparkles className="h-4 w-4" />
                    Re-index repository
                  </Command.Item>
                </Command.Group>
                <Command.Group heading="Forge" className="text-xs text-muted-foreground px-2 py-1.5">
                  <Command.Item
                    className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-2 text-sm aria-selected:bg-secondary"
                    onSelect={() => {
                      onAction({ id: "agent-focus" });
                      onOpenChange(false);
                    }}
                  >
                    <Terminal className="h-4 w-4" />
                    Focus agent panel
                  </Command.Item>
                  <Command.Item
                    className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-2 text-sm aria-selected:bg-secondary"
                    onSelect={() => {
                      onAction({ id: "settings" });
                      onOpenChange(false);
                    }}
                  >
                    <Settings className="h-4 w-4" />
                    API keys & settings
                  </Command.Item>
                </Command.Group>
              </Command.List>
              <div className="border-t border-border px-3 py-2 text-[11px] text-muted-foreground">
                <kbd className="rounded bg-secondary px-1">↵</kbd> run NL as palette command ·{" "}
                <kbd className="rounded bg-secondary px-1">esc</kbd> close
              </div>
            </Command>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
