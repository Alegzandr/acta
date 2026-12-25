/** "Undo import I-3?": what it would do, counted, then the undo if that still holds. */
import { useEffect, useState } from "react";
import { importId } from "../../core/model.ts";
import type { UndoPreview } from "../../core/store/imports-undo.ts";
import { act } from "../act.ts";
import { useApp } from "../context.ts";
import { call } from "../data.ts";
import { Button, Dialog, DialogForm, FieldNote } from "../design/index.ts";
import { stateText, undoLines } from "./model.ts";
import { showInTrash, undoDialog } from "./state.ts";
import "./imports.css";

const SLOW_MS = 400;

export default function UndoImport({ id }: { id: number }) {
  const app = useApp();
  const { t } = app;
  const [preview, setPreview] = useState<UndoPreview | null>(null);
  const [said, setSaid] = useState<"changed" | "failed" | null>(null);
  const [busy, setBusy] = useState<"counting" | "undoing" | null>("counting");
  const [slow, setSlow] = useState(false);
  const name = importId(id);

  useEffect(() => {
    if (busy !== "counting") return;
    let gone = false;
    void call("imports.undoPreview", { id }).then((found) => {
      if (gone) return;
      if ("ok" in found) setPreview(found.ok);
      else setSaid("failed");
      setBusy(null);
    });
    return () => {
      gone = true;
    };
  }, [busy, id]);
  useEffect(() => {
    setSlow(false);
    if (busy === null) return;
    const timer = setTimeout(() => setSlow(true), SLOW_MS);
    return () => clearTimeout(timer);
  }, [busy]);
  // What was pressed is disabled while it runs: the focus comes back to the safe button.
  useEffect(() => {
    if (busy === null && said) document.querySelector<HTMLElement>("dialog[open] [data-autofocus]")?.focus();
  }, [busy, said]);

  const close = () => {
    if (busy !== "undoing") undoDialog.set(null);
  };
  const run = async () => {
    if (busy) return;
    setSaid(null);
    if (!preview) return setBusy("counting");
    setBusy("undoing");
    const result = await act(app, "imports.undo", { id, expected: preview }, { failed: () => null });
    setBusy(null);
    if ("error" in result) return setSaid("failed");
    if (!result.ok.undone) {
      setPreview(result.ok.preview);
      return setSaid("changed");
    }
    undoDialog.set(null);
    const done = t("imports.undone", { id: name });
    const { records, link } = preview;
    app.toast(
      result.ok.settingsLeft ? `${done} ${t("imports.undo.unreachable")}` : done,
      records > 0 || link?.unlinked
        ? { label: t("imports.show_trash"), run: () => showInTrash(app, { kind: "import", id }) }
        : undefined,
    );
  };

  const blocked = preview?.blocked ?? null;
  const { lines, way } = preview && !blocked ? undoLines(t, preview) : { lines: [], way: null };
  const title = t("imports.undo.title", { id: name });
  return (
    <Dialog label={title} onClose={close}>
      <DialogForm
        title={title}
        onSubmit={() => void run()}
        actions={
          <>
            <Button onClick={close} disabled={busy === "undoing"} data-autofocus>
              {t("imports.undo.keep")}
            </Button>
            {!blocked && (
              <Button type="submit" variant="primary" disabled={busy !== null}>
                {busy === "undoing" && slow
                  ? t("imports.undo.running")
                  : t(!preview && busy === null ? "common.try_again" : "imports.undo.confirm")}
              </Button>
            )}
          </>
        }
      >
        <div className="i-undo-lines" aria-busy={busy === "counting"}>
          {blocked && (
            <p className="a-dialog-text">
              {blocked.why === "undone"
                ? t("imports.undone", { id: name })
                : stateText(
                    t,
                    { blocked, projectTitle: "", undoneAt: null, trash: "nothing" },
                    { when: "", author: "" },
                  )}
            </p>
          )}
          {busy === "counting" && slow && <p className="a-dialog-text">{t("common.checking")}</p>}
          {lines.map((line) => (
            <p key={line} className="a-dialog-text a-num">
              {line}
            </p>
          ))}
        </div>
        {way && <FieldNote>{way}</FieldNote>}
        {said && <FieldNote tone={said === "failed" ? "danger" : "warning"}>{t(`imports.undo.${said}`)}</FieldNote>}
      </DialogForm>
    </Dialog>
  );
}
