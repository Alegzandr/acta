/** The file and the private key of an entry: chosen, taken in, saved elsewhere and removed. */

import { type ReactNode, useEffect, useState } from "react";
import type { VaultEntry } from "../../core/vault/model.ts";
import type { Result } from "../../shared/ipc.ts";
import type { FileKept, FileProblem, KeyKept } from "../../shared/vault.ts";
import { useApp } from "../context.ts";
import { call } from "../data.ts";
import { diskReason } from "../disk-reason.ts";
import { edit } from "./changes.ts";
import { FilePassword, setSource } from "./files.tsx";
import { useVaultDoor } from "./provider.tsx";
import { problem, useAlive } from "./results.ts";
import { fileProblem } from "./rows.ts";
import { useVault, vaultCall } from "./state.ts";

export interface VaultFiles {
  /** Takes in the file that `read` gives. The vault is unlocked. */
  take: (read: () => Promise<Result<FileKept | FileProblem | null>>) => Promise<void>;
  choose: () => void;
  save: () => void;
  remove: () => void;
  /** From the clipboard or a file. `onLocked` when a passphrase locks the key. */
  setKey: (from: "pasteKey" | "chooseKey", onLocked: () => void) => void;
  dialog: ReactNode;
}

export function useVaultFiles(entry: VaultEntry): VaultFiles {
  const { t, toast } = useApp();
  const door = useVaultDoor();
  const alive = useAlive();
  const [waiting, setWaiting] = useState<string | null>(null);
  const { unlocked } = useVault();
  // A lock drops the file that waits.
  useEffect(() => {
    if (!unlocked) setWaiting(null);
  }, [unlocked]);
  const { id } = entry;
  const unlockedHere = (then: () => void) => door.unlock(() => alive.current && then());

  const failed = (result: Result<unknown>): boolean => {
    const wrong = problem(t, result);
    if (wrong) toast(wrong, "error");
    return wrong !== null;
  };
  const refused = (found: FileProblem) => {
    const wrong = fileProblem(t, found, "file");
    if (wrong) toast(wrong, "error");
  };
  const forget = () => {
    setWaiting(null);
    void vaultCall("cancel", null);
  };

  const take: VaultFiles["take"] = async (read) => {
    const result = await edit(entry, read);
    if (failed(result) || !("ok" in result) || !result.ok) return;
    if (!("problem" in result.ok)) return void setSource(id, result.ok.source);
    const { ok: found } = result;
    if (found.problem !== "needs_password") return refused(found);
    if (alive.current) setWaiting(found.name);
    else forget();
  };
  const choose = () => unlockedHere(() => void take(() => vaultCall("chooseFile", { id })));

  const open = async (password: string): Promise<"wrong" | "over"> => {
    const result = await edit(entry, () => vaultCall("openFile", { password }));
    if ("ok" in result && result.ok && "problem" in result.ok && result.ok.problem === "wrong_password") return "wrong";
    setWaiting(null);
    if (failed(result) || !("ok" in result) || !result.ok) return "over";
    if ("problem" in result.ok) refused(result.ok);
    else void setSource(id, result.ok.source);
    return "over";
  };

  const save = () =>
    unlockedHere(async () => {
      const result = await vaultCall("saveFile", { id });
      if (failed(result) || !("ok" in result) || !result.ok) return;
      const { ok: saved } = result;
      if ("failed" in saved)
        return toast(t("vault.file.save_failed", { reason: diskReason(t, saved.failed) }).trim(), "error");
      toast(t(saved.key ? "vault.file.saved_key" : "vault.file.saved", { file: saved.file }));
    });

  const setKey: VaultFiles["setKey"] = (from, onLocked) =>
    unlockedHere(async () => {
      const result = await edit<KeyKept | { locked: boolean } | FileProblem | null>(entry, () =>
        vaultCall(from, { id }),
      );
      if (failed(result) || !("ok" in result)) return;
      if (!result.ok) {
        if (from === "pasteKey") toast(t("vault.key.paste_none"), "error");
        return;
      }
      if ("problem" in result.ok) return refused(result.ok);
      if ("source" in result.ok) void setSource(id, result.ok.source);
      if (result.ok.locked && alive.current) onLocked();
    });

  return {
    take,
    choose,
    save,
    setKey,
    remove: () => void edit(entry, () => call("vault.deleteFile", { id })).then(failed),
    dialog: waiting !== null && <FilePassword key={waiting} file={waiting} onOpen={open} onClose={forget} />,
  };
}
