/** "Reset Acta?": a word is typed, as nothing brings the data back. */
import { useEffect, useState } from "react";
import { useApp } from "../context.ts";
import { call } from "../data.ts";
import { Button, Checkbox, Dialog, DialogForm, FieldNote, Labelled, TextField } from "../design/index.ts";
import { isResetWord, resetCountsText, restartRefusal } from "./model.ts";

type Scope = Awaited<ReturnType<typeof window.acta.exchange.resetScope>>;

export function Reset({ onClose, onBackup }: { onClose: () => void; onBackup: () => void }) {
  const { t, info } = useApp();
  const [typed, setTyped] = useState("");
  const [signOut, setSignOut] = useState(false);
  const [voiceModels, setVoiceModels] = useState(false);
  const [counts, setCounts] = useState("");
  const [scope, setScope] = useState<Scope | null>(null);
  /** Folders that could not be reached: the next press resets without them. */
  const [kept, setKept] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const withData = info.lost === null;
  useEffect(() => {
    void window.acta.exchange.resetScope().then(setScope);
    if (withData) {
      void call("data.resetCounts", null).then(
        (found) => "ok" in found && found.ok && setCounts(resetCountsText(t, found.ok)),
      );
    }
  }, [t, withData]);

  const ready = isResetWord(t, typed) && !busy;
  const run = async () => {
    if (!ready) return;
    setBusy(true);
    setError(null);
    const result = await window.acta.exchange.reset({ signOut, voiceModels }, kept > 0);
    // Acta is about to start again.
    if ("ok" in result && result.ok === 0) return;
    setBusy(false);
    if ("ok" in result) setKept(result.ok);
    else
      setError(restartRefusal(t, result.error, result.error.data.problem === "busy" ? "reset.failed" : "error.save"));
  };
  const leave = (to: () => void) => {
    if (busy) return;
    if (kept > 0) void window.acta.exchange.cancelReset();
    to();
  };
  const cancel = () => leave(onClose);
  const word = t("reset.type", { word: t("reset.word") });
  return (
    <Dialog label={t("reset.title")} onClose={cancel}>
      <DialogForm
        title={t("reset.title")}
        text={t("reset.body")}
        onSubmit={() => void run()}
        aside={
          withData && (
            <Button onClick={() => leave(onBackup)} disabled={busy}>
              {t("reset.backup")}
            </Button>
          )
        }
        actions={
          <>
            <Button onClick={cancel} disabled={busy} data-autofocus>
              {t("common.cancel")}
            </Button>
            <Button type="submit" variant="danger" disabled={!ready}>
              {t(kept > 0 ? "reset.anyway" : "reset.confirm")}
            </Button>
          </>
        }
      >
        {counts && <p className="a-dialog-text a-num">{counts}</p>}
        <FieldNote>{t("reset.kept")}</FieldNote>
        {scope?.earlier && <FieldNote>{t("reset.earlier", { path: scope.earlier })}</FieldNote>}
        <Checkbox checked={signOut} onChange={setSignOut}>
          {t("reset.sign_out")}
        </Checkbox>
        {scope?.models && (
          <Checkbox checked={voiceModels} onChange={setVoiceModels}>
            {t("reset.voice_models")}
          </Checkbox>
        )}
        <Labelled label={word}>
          <TextField aria-label={word} value={typed} onChange={(e) => setTyped(e.target.value)} />
        </Labelled>
        {kept > 0 && <FieldNote tone="warning">{t("reset.unreachable", { n: kept })}</FieldNote>}
        {error && <FieldNote tone="danger">{error}</FieldNote>}
      </DialogForm>
    </Dialog>
  );
}
