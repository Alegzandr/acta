/**
 * Runs before an extension's worker and before its own pages, never before a web
 * page. The workers of web sites come through here too and get nothing: the main
 * process answers the workers and the pages of its extensions only.
 */
import { contextBridge, ipcRenderer } from "electron";
import { type ExtensionBridge, installApis } from "./extension-apis.ts";

const isWorker = (process.type as string) === "service-worker";
const bridge: ExtensionBridge = {
  ask: async (what, ...args) => {
    const { is, error } = await ipcRenderer.invoke("extension.ask", what, args);
    if (error !== undefined) throw new Error(error);
    return is;
  },
  prompt: isWorker ? null : (message, value) => ipcRenderer.sendSync("extension.prompt", message, value),
  listen: (heard) => {
    // A worker answers, and may be told twice when its answer is late.
    const known = new Set<number>();
    ipcRenderer.on("extension.event", (_event, name: string, args: unknown[], event?: number) => {
      if (event !== undefined) {
        void ipcRenderer.invoke("extension.ask", "heard", [event]);
        if (known.has(event)) return;
        known.add(event);
      }
      heard(name, args);
    });
  },
};
contextBridge.executeInMainWorld({ func: installApis, args: [bridge] });

/** A popup is as large as what it holds. Electron says it of no view. */
function tellSize(): void {
  const { documentElement: root, body } = document;
  if (!body) return;
  let sent = "";
  const tell = () => {
    const { offsetWidth, offsetHeight } = body;
    const { marginLeft, marginRight, marginTop, marginBottom } = getComputedStyle(body);
    const [left, right, top, bottom] = [marginLeft, marginRight, marginTop, marginBottom].map(Number.parseFloat);
    // Its scroll bar, once it is higher than a popup may be.
    const bar = innerWidth - root.clientWidth;
    // What is wider than the page counts too, even where the page hides it.
    // The body, in a page without a doctype.
    const page = document.scrollingElement ?? root;
    const beyond = page.scrollWidth > page.clientWidth ? page.scrollWidth : 0;
    const width = Math.max(offsetWidth + (left || 0) + (right || 0), beyond) + bar;
    const height = offsetHeight + (top || 0) + (bottom || 0);
    const size = [Math.ceil(width), Math.ceil(height)];
    if (String(size) === sent) return;
    sent = String(size);
    ipcRenderer.send("extension.size", ...size);
  };
  new ResizeObserver(tell).observe(body);
}
if (!isWorker) document.addEventListener("DOMContentLoaded", tellSize);
