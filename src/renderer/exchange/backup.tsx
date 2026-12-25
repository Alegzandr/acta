/** "Back up": everything or this project, under a passphrase of its own. */
import { useState } from "react";
import { sizeText } from "../../shared/i18n/size.ts";
import { useApp } from "../context.ts";
import { useQuery } from "../data.ts";
import { Button, Checkbox, Dialog, DialogForm, FieldNote, Segmented } from "../design/index.ts";
import { useActiveProject } from "../places.ts";
import { useVaultDoor } from "../vault/provider.tsx";
import { useVault } from "../vault/state.ts";
import { opensWithRecovery } from "./model.ts";
import { Cancel, useNewPassphrase, useSaving } from "./parts.tsx";

export function Backup({ onClose }: { onClose: () => void }) {
  const { t, preferences } = useApp();
  const active = useActiveProject();
  const [scope, setScope] = useState<"all" | "project">("all");
  const [files, setFiles] = useState(true);
  const projectId = scope === "project" ? active : null;
  const totals = useQuery("files.totals", { projectId }).data;
  const passphrase = useNewPassphrase();
  const vault = useVaultNote(projectId);
  const door = useVaultDoor();
  const { busy, said, save } = useSaving("export.too_large", onClose);
  return (
    <Dialog label={t("export.title")} onClose={() => !busy && onClose()}>
      <DialogForm
        title={t("export.title")}
        onSubmit={() =>
          passphrase.ready &&
          !busy &&
          void save(window.acta.exchange.backup({ projectId, files, passphrase: passphrase.value }), (saved) =>
            t("export.done", { n: saved.projects, file: saved.name }),
          )
        }
        aside={
          vault.locked && (
            <Button onClick={() => door.unlock()} disabled={busy}>
              {t("vault.unlock_ellipsis")}
            </Button>
          )
        }
        actions={
          <>
            <Cancel onClick={onClose} disabled={busy} />
            <Button type="submit" variant="primary" disabled={!passphrase.ready || busy}>
              {t("export.choose")}
            </Button>
          </>
        }
      >
        {active !== null && (
          <div>
            <Segmented
              label={t("export.title")}
              value={scope}
              onChange={setScope}
              options={[
                { value: "all", label: t("export.scope.all") },
                { value: "project", label: t("export.scope.project") },
              ]}
            />
          </div>
        )}
        {totals && totals.files > 0 && (
          <Checkbox checked={files} onChange={setFiles}>
            {t("export.include_files", { size: sizeText(preferences.language, totals.bytes) })}
          </Checkbox>
        )}
        {passphrase.fields}
        <FieldNote>{t("export.passphrase.lost")}</FieldNote>
        {vault.said && <FieldNote>{vault.said}</FieldNote>}
        {said}
      </DialogForm>
    </Dialog>
  );
}

/** What will open the vault in this backup, when there is one in it. */
function useVaultNote(projectId: number | null): { said: string | null; locked: boolean } {
  const { t } = useApp();
  const { unlocked, windowsHello } = useVault();
  const info = useQuery("vault.info", null).data;
  const within = useQuery("vault.projects", null).data;
  if (!info || !within || !(projectId === null ? info.entries > 0 : within.includes(projectId))) {
    return { said: null, locked: false };
  }
  if (unlocked) return { said: t("export.vault_included"), locked: false };
  const has = { recovery: info.recoveryMadeAt !== null, password: info.passwordChangedAt !== null };
  const opens = opensWithRecovery(has, windowsHello) ? "export.vault_opens_recovery" : "export.vault_opens_master";
  return { said: `${t(opens)} ${t("export.vault_unlock_hint")}`, locked: true };
}
