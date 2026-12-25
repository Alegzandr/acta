/** "Delete 3 items permanently?", with the snapshots that still hold them when asked. */
import { useState } from "react";
import type { TrashRef } from "../../core/model.ts";
import type { PurgePreview } from "../../core/store/purge.ts";
import { useApp } from "../context.ts";
import { useQuery } from "../data.ts";
import { Button, Checkbox, Dialog, DialogForm } from "../design/index.ts";
import { eraseSnapshots, SnapshotsLost } from "../exchange/erase.tsx";
import { confirmLines, confirmTitle } from "./model.ts";

interface Props {
  goes: PurgePreview;
  all: boolean;
  onClose: () => void;
  /** Without the snapshots. */
  onDelete: (records: TrashRef[]) => void;
}

export function ConfirmPurge({ goes, all, onClose, onDelete }: Props) {
  const app = useApp();
  const { t } = app;
  const snapshots = useQuery("data.stored", null).data?.snapshots ?? 0;
  const [chosen, setErase] = useState(false);
  const [busy, setBusy] = useState(false);
  const erase = chosen && snapshots > 0;
  const title = confirmTitle(t, goes.chosen.length, all);
  const run = async () => {
    if (busy) return;
    if (!erase) return onDelete(goes.chosen);
    setBusy(true);
    await eraseSnapshots(app, goes.chosen);
    onClose();
  };
  return (
    <Dialog label={title} onClose={() => !busy && onClose()}>
      <DialogForm
        title={title}
        onSubmit={() => void run()}
        actions={
          <>
            <Button onClick={onClose} disabled={busy} data-autofocus>
              {t("common.cancel")}
            </Button>
            <Button type="submit" variant="danger" disabled={busy}>
              {t("trash.confirm_delete")}
            </Button>
          </>
        }
      >
        {confirmLines(t, goes, all, snapshots > 0 && !erase).map((line) => (
          <p key={line} className="a-dialog-text">
            {line}
          </p>
        ))}
        {snapshots > 0 && (
          <Checkbox checked={chosen} onChange={(on) => !busy && setErase(on)}>
            {t("snapshots.erase.also", { n: snapshots })}
          </Checkbox>
        )}
        {erase && <SnapshotsLost />}
      </DialogForm>
    </Dialog>
  );
}
