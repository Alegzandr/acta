import path from "node:path";
import { refreshLinkIndex } from "../core/store/folders.ts";
import { type Cli, Usage } from "./cli.ts";

export function snapshot({ args, store, print }: Cli): void {
  const [action, wanted, ...rest] = args;
  if (action === "list" && wanted === undefined) {
    const all = store().snapshots();
    print(all.map((s) => `${path.basename(s.path)}  ${s.kind}`).join("\n") || "no snapshots yet");
    return;
  }
  if (action === "restore" && wanted !== undefined && rest.length === 0) {
    if (process.env.CLAUDECODE) throw new Usage("Restoring a snapshot is for you to run, not Claude Code.");
    const all = store().snapshots();
    const picked = wanted === "latest" ? all[0] : all.find((s) => path.basename(s.path) === wanted);
    if (!picked) throw new Usage("no such snapshot; see acta snapshot list");
    store().restoreSnapshot(picked.path);
    refreshLinkIndex(store());
    print(`ok restored ${path.basename(picked.path)}; the state before it was snapshotted first`);
    return;
  }
  throw new Usage("acta snapshot list, or acta snapshot restore <name or latest>");
}
