/** Native folder picker in Tauri; prompt fallback in plain Vite. */
export async function pickWorkspaceFolder(): Promise<string | null> {
  try {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const selected = await open({ directory: true, multiple: false });
    if (typeof selected === "string") return selected;
    if (Array.isArray(selected) && selected[0]) return selected[0];
    return null;
  } catch {
    const p = window.prompt("Workspace absolute path (dev fallback)");
    return p?.trim() || null;
  }
}
