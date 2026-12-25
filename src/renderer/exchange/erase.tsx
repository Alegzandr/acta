/** Deleting the snapshots, which still hold what was deleted for good: from Settings, or with what goes from the trash. */
import { useEffect, useState } from "react";
import type { TrashRef } from "../../core/model.ts";
import { dateTime } from "../../shared/i18n/time.ts";
import { type AppContext, useApp } from "../context.ts";
import { useQuery } from "../data.ts";
import { Button, Dialog, DialogForm, FieldNote } from "../design/index.ts";

/** What goes and what stays, exactly. Nothing while the list is read. */
export function SnapshotsLost() {
  const { t, preferences } = useApp();
  const list = useQuery("data.snapshots", null).data;
  const [scope, setScope] = useState<Awaited<ReturnType<typeof window.acta.exchange.resetScope>> | null>(null);
  useEffect(() => {
    void window.acta.exchange.resetScope().then(setScope);
  }, []);
  const oldest = list?.at(-1);
  if (!list || !oldest) return null;
  const datetime = dateTime(preferences.language, oldest.takenAt);
  return (
    <>
      <FieldNote tone="warning">{t("snapshots.erase.lost", { n: list.length, datetime })}</FieldNote>
      <FieldNote>{t("snapshots.erase.new")}</FieldNote>
      <FieldNote>{t("snapshots.erase.backups")}</FieldNote>
      {scope?.aside.map((path) => (
        <FieldNote key={path}>{t("snapshots.erase.aside", { path })}</FieldNote>
      ))}
      {scope?.earlier && <FieldNote>{t("reset.earlier", { path: scope.earlier })}</FieldNote>}
    </>
  );
}

/** Does it, and says how it ended. */
export async function eraseSnapshots({ t, toast }: Pick<AppContext, "t" | "toast">, records: TrashRef[]) {
  const result = await window.acta.exchange.eraseSnapshots(records);
  if ("error" in result || !result.ok.purged) {
    return toast(t(records.length > 0 ? "trash.delete_failed" : "snapshots.erase.failed"), "error");
  }
  const { snapshots, left } = result.ok;
  if (snapshots === "kept") {
    return toast(t(records.length > 0 ? "snapshots.erase.kept" : "snapshots.erase.failed"), "error");
  }
  if (left > 0) return toast(t("snapshots.erase.left", { n: left }), "error");
  toast(t("snapshots.erase.done"));
}

export function EraseSnapshots({ onClose }: { onClose: () => void }) {
  const app = useApp();
  const { t } = app;
  const trash = useQuery("trash.list", {}).data;
  const [busy, setBusy] = useState(false);
  const title = t("snapshots.erase.title");
  const run = async () => {
    if (busy) return;
    setBusy(true);
    await eraseSnapshots(app, []);
    onClose();
  };
  return (
    <Dialog label={title} onClose={() => !busy && onClose()}>
      <DialogForm
        title={title}
        text={t("snapshots.erase.body")}
        onSubmit={() => void run()}
        actions={
          <>
            <Button onClick={onClose} disabled={busy} data-autofocus>
              {t("common.cancel")}
            </Button>
            <Button type="submit" variant="danger" disabled={busy}>
              {t("snapshots.erase.confirm")}
            </Button>
          </>
        }
      >
        <SnapshotsLost />
        {trash && trash.total > 0 && <FieldNote>{t("snapshots.erase.trash", { n: trash.total })}</FieldNote>}
      </DialogForm>
    </Dialog>
  );
}
