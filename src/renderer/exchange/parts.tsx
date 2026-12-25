/** What these dialogs share. */
import { type ReactNode, useState } from "react";
import type { SavedFile } from "../../shared/exchange.ts";
import type { Key } from "../../shared/i18n/index.ts";
import type { Result } from "../../shared/ipc.ts";
import { useApp } from "../context.ts";
import { Button, FieldNote, NewSecret } from "../design/index.ts";
import { passphraseNote, passphraseReady, saveRefusal } from "./model.ts";

export function Cancel({ onClick, disabled, label }: { onClick: () => void; disabled?: boolean; label?: string }) {
  const { t } = useApp();
  return (
    <Button onClick={onClick} disabled={disabled}>
      {label ?? t("common.cancel")}
    </Button>
  );
}

export function useNewPassphrase() {
  const { t } = useApp();
  const [value, onChange] = useState("");
  const [repeat, onRepeat] = useState("");
  const note = passphraseNote(t, value, repeat);
  const fields = (
    <NewSecret
      label={t("export.passphrase")}
      repeatLabel={t("export.passphrase.repeat")}
      {...{ value, repeat, onChange, onRepeat, ...(note && { note }) }}
    />
  );
  return { value, ready: passphraseReady(value, repeat), fields };
}

/** Writes the file once a place was chosen. Given up or refused, the dialog stays with what was typed. */
export function useSaving<Saved extends { name: string } = SavedFile>(
  tooLarge: Key,
  onSaved: () => void,
  failed: Key = "error.save",
) {
  const { t, toast, preferences } = useApp();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async (writing: Promise<Result<Saved | null>>, done: (saved: Saved) => string) => {
    setBusy(true);
    setError(null);
    const result = await writing;
    setBusy(false);
    if ("error" in result) return setError(saveRefusal(t, preferences.language, result.error, { tooLarge, failed }));
    if (!result.ok) return;
    onSaved();
    toast(done(result.ok), { label: t("export.show"), run: () => void window.acta.exchange.showSaved() });
  };
  const said: ReactNode = error && <FieldNote tone="danger">{error}</FieldNote>;
  return { busy, said, save };
}
