/** "Import": the passphrase, then what the import would do. Nothing is written before Import. */
import { useEffect, useMemo, useRef, useState } from "react";
import type { WireError } from "../../core/error.ts";
import type { ImportChanges as Changes } from "../../core/exchange/changes.ts";
import type { ImportInto } from "../../core/exchange/place.ts";
import { refId } from "../../core/model.ts";
import type { OpenedBackup, Preview } from "../../shared/exchange.ts";
import { dateText } from "../../shared/i18n/time.ts";
import { useApp } from "../context.ts";
import {
  Button,
  Dialog,
  DialogForm,
  FieldNote,
  ImportChanges,
  ImportTable,
  Labelled,
  SecretField,
  Select,
} from "../design/index.ts";
import { useVault } from "../vault/state.ts";
import { useMenu } from "../vault/use-menu.tsx";
import { changeText, elsewhereText, importCounts, importedText, importRefusal, vaultLine } from "./model.ts";
import { Cancel } from "./parts.tsx";

interface Props {
  name: string;
  refused: WireError | null;
  onClose: () => void;
}

export function Import({ name, refused, onClose }: Props) {
  const { t, preferences } = useApp();
  const [opened, setOpened] = useState<OpenedBackup | null>(null);
  const [failed, setFailed] = useState(refused);
  /** An import that writes is not given up. */
  const [writing, setWriting] = useState(false);
  // The main process holds the file, and the key of its vault, until then.
  useEffect(() => () => void window.acta.exchange.closeImport(), []);
  const title = t("import.title", { file: name });
  return (
    <Dialog label={title} onClose={() => !writing && onClose()}>
      {failed ? (
        <DialogForm
          title={title}
          text={importRefusal(t, preferences.language, failed)}
          actions={<Cancel onClick={onClose} label={t("common.close")} />}
        />
      ) : opened ? (
        <Confirming {...{ title, opened, writing, setWriting, onClose }} />
      ) : (
        <Passphrase title={title} onOpened={setOpened} onFailed={setFailed} onClose={onClose} />
      )}
    </Dialog>
  );
}

interface PassphraseProps {
  title: string;
  onOpened: (opened: OpenedBackup) => void;
  onFailed: (error: WireError) => void;
  onClose: () => void;
}

function Passphrase({ title, onOpened, onFailed, onClose }: PassphraseProps) {
  const { t } = useApp();
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [wrong, setWrong] = useState(false);
  const open = async () => {
    if (value === "" || busy) return;
    setBusy(true);
    setWrong(false);
    const result = await window.acta.exchange.openImport(value);
    if ("ok" in result) onOpened(result.ok);
    else if (result.error.code === "wrong_passphrase") setWrong(true);
    else onFailed(result.error);
    setBusy(false);
  };
  return (
    <DialogForm
      title={title}
      onSubmit={() => void open()}
      actions={
        <>
          <Cancel onClick={onClose} />
          <Button type="submit" variant="primary" disabled={value === "" || busy}>
            {t("import.open")}
          </Button>
        </>
      }
    >
      <Labelled label={t("export.passphrase")}>
        <SecretField
          data-autofocus
          label={t("export.passphrase")}
          value={value}
          invalid={wrong}
          onChange={(e) => {
            setValue(e.target.value);
            setWrong(false);
          }}
        />
      </Labelled>
      {wrong && <FieldNote tone="danger">{t("import.wrong_passphrase")}</FieldNote>}
    </DialogForm>
  );
}

interface ConfirmingProps {
  title: string;
  opened: OpenedBackup;
  writing: boolean;
  setWriting: (writing: boolean) => void;
  onClose: () => void;
}

function Confirming({ title, opened, writing, setWriting, onClose }: ConfirmingProps) {
  const { t, toast, preferences } = useApp();
  const vault = useVault();
  const { places } = opened;
  const [into, setInto] = useState<ImportInto | null>(places?.suggested ?? null);
  const [preview, setPreview] = useState<Preview>(opened);
  /** Read again for another project. */
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState(false);
  const [menu, openMenu] = useMenu();
  const { report } = preview;
  const changes = useMemo((): Changes => JSON.parse(preview.changes), [preview]);

  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
    };
  }, []);

  const choose = async (next: ImportInto) => {
    setBusy(true);
    const result = await window.acta.exchange.previewInto(next);
    // That project is gone: back to the file's own.
    if (gone.current) return;
    const again = "ok" in result ? result : await window.acta.exchange.previewInto("own");
    setBusy(false);
    if (!("ok" in again)) {
      toast(t("error.save"), "error");
      return onClose();
    }
    setInto("ok" in result ? next : "own");
    setPreview(again.ok);
  };
  const run = async () => {
    if (busy || writing) return;
    setWriting(true);
    const result = await window.acta.exchange.import(into);
    onClose();
    if ("error" in result) toast(t("error.save"), "error");
    else if (result.ok) toast(importedText(t, result.ok));
  };

  const own =
    places && t(places.ownId === null ? "import.into.own" : "import.into.own_here", { project: places.ownTitle });
  const chosen = typeof into === "object" && into ? into.projectId : null;
  const vaultSaid = vaultLine(t, { report, vault: opened.vault }, vault);
  const elsewhere = elsewhereText(t, changes);
  const label = t("import.into");
  return (
    <DialogForm
      title={title}
      text={t("import.meta", {
        date: dateText(preferences.language, new Date(opened.exportedAt)),
        n: String(opened.version),
        projects: t("count.projects", { n: opened.projects }),
      })}
      onSubmit={() => void run()}
      actions={
        <>
          <Button onClick={onClose} disabled={writing} data-autofocus>
            {t("common.cancel")}
          </Button>
          <Button type="submit" variant="primary" disabled={busy || writing}>
            {t("import.confirm")}
          </Button>
        </>
      }
    >
      {places && own && (
        <Labelled label={label}>
          <Select
            label={label}
            value={places.others.find(({ id }) => id === chosen)?.title ?? own}
            onOpen={(at) =>
              openMenu(at, label, [
                { label: own, checked: chosen === null, run: () => void choose("own") },
                ...(places.others.length > 0 ? (["line"] as const) : []),
                ...places.others.map((project) => ({
                  ...{ label: project.title, checked: project.id === chosen },
                  run: () => void choose({ projectId: project.id }),
                })),
              ])
            }
          />
        </Labelled>
      )}
      <ImportTable counts={importCounts(t, report)} />
      {report.revived > 0 && <FieldNote>{t("import.revives", { n: report.revived })}</FieldNote>}
      <p className="a-dialog-text">{t("import.safe")}</p>
      {vaultSaid && <FieldNote>{vaultSaid}</FieldNote>}
      {(changes.rows.length > 0 || elsewhere) &&
        (shown ? (
          <ImportChanges
            changes={changes.rows.map((change) => ({
              ...{ id: refId(change.record), title: change.title, what: changeText(t, change) },
              ...(change.status && { status: change.status }),
            }))}
            {...(elsewhere && { elsewhere })}
          />
        ) : (
          <div>
            <Button variant="ghost" onClick={() => setShown(true)}>
              {t("import.show_changes")}
            </Button>
          </div>
        ))}
      {menu}
    </DialogForm>
  );
}
