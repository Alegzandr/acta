/** Files that come into the vault: the password one waits for, and the copy left on the disk. */
import { type DragEvent, type ReactNode, useState } from "react";
import type { SourceFile } from "../../shared/vault.ts";
import { useApp } from "../context.ts";
import { call, useQuery } from "../data.ts";
import { Button, Dialog, DialogForm, FieldNote, Labelled, Notice, SecretField } from "../design/index.ts";
import { store } from "../store.ts";
import { vaultCall } from "./state.ts";

interface Left {
  file: SourceFile;
  /** What the entry sealed of it: once that changes, by an undo too, the vault may no longer hold it. */
  seal: string;
}
/** The file last taken in by each entry, while it still lets who reads it in. */
const sources = store<ReadonlyMap<number, Left>>(new Map());
function put(id: number, left: Left | null): void {
  const next = new Map(sources.get());
  if (left) next.set(id, left);
  else next.delete(id);
  sources.set(next);
}
export async function setSource(id: number, file: SourceFile | null): Promise<void> {
  const seal = file && (await call("vault.sealOf", { id }));
  put(id, seal && "ok" in seal ? { file, seal: seal.ok } : null);
}

/** To the system's trash; where it cannot go there, the person is told where it is. */
export function useTrashSource(): (file: SourceFile) => void {
  const { t, toast } = useApp();
  return ({ token }) =>
    void vaultCall("trashSource", { token }).then((result) => {
      if (!("ok" in result)) return toast(t("error.save"), "error");
      if (result.ok) toast(t("vault.import.trash_failed", { path: result.ok.left }), "error");
    });
}

export function SourceNotice({ id }: { id: number }) {
  const { t } = useApp();
  const trash = useTrashSource();
  const left = sources.use().get(id);
  const seal = useQuery("vault.sealOf", { id }).data;
  if (!left || left.seal !== seal) return null;
  return (
    <Notice
      tone="warning"
      actions={
        <>
          <Button
            compact
            onClick={() => {
              put(id, null);
              trash(left.file);
            }}
          >
            {t("vault.import.trash")}
          </Button>
          <Button compact variant="ghost" onClick={() => put(id, null)}>
            {t("vault.import.keep")}
          </Button>
        </>
      }
    >
      {t("vault.file.source_notice", { file: left.file.name })}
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
              // The one being tried is not the one shown: wait for its answer.
              if (state === "busy") return;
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
