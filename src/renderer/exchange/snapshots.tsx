/** "Restore from snapshot": everything as it was, after a restart. */
import { useState } from "react";
import type { WireError } from "../../core/error.ts";
import { sizeText } from "../../shared/i18n/size.ts";
import { dateTime } from "../../shared/i18n/time.ts";
import { useApp } from "../context.ts";
import { useQuery } from "../data.ts";
import { Button, Dialog, DialogForm, FieldNote, PickOne } from "../design/index.ts";
import { restartRefusal, snapshotLabel } from "./model.ts";
import { Cancel } from "./parts.tsx";

export function Snapshots({ onClose }: { onClose: () => void }) {
  const { t, info, preferences } = useApp();
  const { language } = preferences;
  const list = useQuery("data.snapshots", null).data;
  const [chosen, setChosen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<WireError | null>(null);
  if (!list) return null;
  const snapshot = list.find(({ name }) => name === chosen);
  const title = t("snapshot.title");
  const restore = async () => {
    if (!snapshot || busy) return;
    setBusy(true);
    setFailed(null);
    const result = await window.acta.exchange.restore(snapshot.name);
    // Acta is about to start again.
    if ("ok" in result) return;
    setBusy(false);
    setFailed(result.error);
  };
  return (
    <Dialog label={title} onClose={() => !busy && onClose()}>
      <DialogForm
        title={title}
        onSubmit={() => void restore()}
        actions={
          <>
            <Cancel onClick={onClose} disabled={busy} />
            <Button type="submit" variant="danger" disabled={!snapshot || busy}>
              {t("snapshot.confirm")}
            </Button>
          </>
        }
      >
        {list.length === 0 && <p className="a-dialog-text">{t("snapshot.none")}</p>}
        <PickOne
          label={title}
          rows={list.map(({ name, kind, takenAt, size }) => ({
            ...{ id: name, title: dateTime(language, takenAt), detail: snapshotLabel(t, kind, info.version) },
            end: sizeText(language, size),
          }))}
          value={chosen}
          onChange={setChosen}
        />
        {snapshot && (
          <p className="a-dialog-text">{t("snapshot.body", { datetime: dateTime(language, snapshot.takenAt) })}</p>
        )}
        {failed && <FieldNote tone="danger">{restartRefusal(t, failed, "error.save")}</FieldNote>}
      </DialogForm>
    </Dialog>
  );
}
