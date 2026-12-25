/** Files that come into the vault: the password one waits for, and the copy left on the disk. */
import { type DragEvent, type ReactNode, useState } from "react";
import { hasSecret, type VaultEntry } from "../../core/vault/model.ts";
import { useApp } from "../context.ts";
import { Button, Dialog, DialogForm, FieldNote, Labelled, Notice, SecretField } from "../design/index.ts";
import { store } from "../store.ts";
import { vaultCall } from "./state.ts";

/** The file just taken in that still lets who reads it in. The main process knows one, the last. */
const source = store<{ id: number; name: string } | null>(null);
export const setSource = (id: number, name: string | null): void => {
  // Nothing left by this one: that of another entry is no longer the last either.
  source.set(name === null ? null : { id, name });
};

/** To the system's trash; where it cannot go there, the person is told where it is. */
export function useTrashSource(): () => void {
  const { t, toast } = useApp();
  return () => {
    source.set(null);
    void vaultCall("trashSource", null).then((result) => {
      if (!("ok" in result)) return toast(t("error.save"), "error");
      if (result.ok) toast(t("vault.import.trash_failed", { path: result.ok.left }), "error");
    });
  };
}

/** While the entry holds what the file gave: an undo takes the reason away. */
export function SourceNotice({ entry }: { entry: VaultEntry }) {
  const { t } = useApp();
  const trash = useTrashSource();
  const left = source.use();
  if (left?.id !== entry.id || !(hasSecret(entry, "file") || hasSecret(entry, "private_key"))) return null;
  return (
    <Notice
      tone="warning"
      actions={
        <>
          <Button compact onClick={trash}>
            {t("vault.import.trash")}
          </Button>
          <Button compact variant="ghost" onClick={() => source.set(null)}>
            {t("vault.import.keep")}
          </Button>
        </>
      }
    >
      {t("vault.file.source_notice", { file: left.name })}
    </Notice>
  );
}

/** Asked as long as it is wrong. `onOpen` tells whether it was. */
export function FilePassword({
  file,
  onOpen,
  onClose,
}: {
  file: string;
  onOpen: (password: string) => Promise<"wrong" | "over">;
  onClose: () => void;
}) {
  const { t } = useApp();
  const [password, setPassword] = useState("");
  const [state, setState] = useState<"asked" | "busy" | "wrong">("asked");
  const title = t("vault.file.password_title", { file });
  return (
    <Dialog label={title} onClose={onClose}>
      <DialogForm
        title={title}
        text={t("vault.file.password_body")}
        onSubmit={() => {
          if (state === "busy") return;
          setState("busy");
          // Over, the dialog is gone.
          void onOpen(password).then((answer) => answer === "wrong" && setState("wrong"));
        }}
        actions={
          <>
            <Button onClick={onClose}>{t("common.cancel")}</Button>
            <Button type="submit" variant="primary" disabled={state === "busy"}>
              {t("vault.file.open")}
            </Button>
          </>
        }
      >
        <Labelled label={t("vault.field.password")}>
          <SecretField
            data-autofocus
            label={t("vault.field.password")}
            value={password}
            invalid={state === "wrong"}
            onChange={(e) => {
              setState("asked");
              setPassword(e.target.value);
            }}
          />
        </Labelled>
        {state === "wrong" && <FieldNote tone="danger">{t("vault.file.password_wrong")}</FieldNote>}
      </DialogForm>
    </Dialog>
  );
}

const holdsFiles = (e: DragEvent) => e.dataTransfer.types.includes("Files");

/** Takes a file dropped anywhere on what it holds. */
export function FileDrop({ onFile, children }: { onFile: (file: File) => void; children: ReactNode }) {
  const { t } = useApp();
  const [over, setOver] = useState(false);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: only takes what is dropped inside it
    <div
      className="a-file-drop"
      onDragOver={(e) => {
        if (!holdsFiles(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
        setOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
      }}
      onDrop={(e) => {
        setOver(false);
        if (!holdsFiles(e)) return;
        e.preventDefault();
        const [file] = e.dataTransfer.files;
        if (file) onFile(file);
      }}
    >
      {children}
      {over && <div className="a-file-drop-over">{t("vault.file.drop")}</div>}
    </div>
  );
}
