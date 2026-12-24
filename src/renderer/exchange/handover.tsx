/** "Hand over topics": what a colleague takes over, in a file of its own. */
import { useState } from "react";
import type { Owner } from "../../core/model.ts";
import { useApp } from "../context.ts";
import { Button, Dialog, DialogForm, FieldNote, PickTree } from "../design/index.ts";
import { useActiveProject, usePlaces } from "../places.ts";
import { pickRows, preselected, selected, selectedText, type Ticked, toggled } from "./model.ts";
import { Cancel, useNewPassphrase, useSaving } from "./parts.tsx";

export function HandOver({ record, onClose }: { record: Owner | undefined; onClose: () => void }) {
  const { t, preferences } = useApp();
  const { language } = preferences;
  const places = usePlaces();
  const active = useActiveProject();
  const tree = places.tree(record ? (places.get(record)?.place.projectId ?? null) : active);
  /** Null until something is ticked by hand. */
  const [chosen, setChosen] = useState<Ticked | null>(null);
  const passphrase = useNewPassphrase();
  const { busy, said, save } = useSaving("handover.too_large", onClose);
  if (!tree) return null;
  const ticked = chosen ?? preselected(tree, record);
  const rows = pickRows(tree, ticked);
  const selection = selected(tree, ticked);
  const { whole, ...what } = selection;
  const any = what.topics.length + what.epics.length > 0;
  const title = t("handover.title");
  if (rows.length === 0) {
    return (
      <Dialog label={title} onClose={onClose}>
        <DialogForm
          title={title}
          text={t("handover.empty")}
          actions={<Cancel onClick={onClose} label={t("common.close")} />}
        />
      </Dialog>
    );
  }
  return (
    <Dialog label={title} onClose={() => !busy && onClose()}>
      <DialogForm
        title={title}
        text={t("handover.body")}
        onSubmit={() =>
          passphrase.ready &&
          any &&
          !busy &&
          void save(window.acta.exchange.handover({ ...what, passphrase: passphrase.value }), (saved) =>
            saved.topics === 0 && saved.epics > 0
              ? t("handover.done.epics", { n: saved.epics, file: saved.name })
              : t("handover.done", { n: saved.topics, file: saved.name }),
          )
        }
        actions={
          <>
            <Cancel onClick={onClose} disabled={busy} />
            <Button type="submit" variant="primary" disabled={!passphrase.ready || !any || busy}>
              {t("handover.choose")}
            </Button>
          </>
        }
      >
        <PickTree label={title} rows={rows} onToggle={(id) => setChosen(toggled(tree, ticked, id))} />
        <FieldNote>{selectedText(t, language, selection)}</FieldNote>
        {whole.length > 0 && <FieldNote>{t("handover.whole.note")}</FieldNote>}
        {passphrase.fields}
        <FieldNote>
          {t("export.passphrase.lost")} {t("handover.apart")}
        </FieldNote>
        {said}
      </DialogForm>
    </Dialog>
  );
}
