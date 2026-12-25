/** Settings, "Vault": when it locks, and what opens it. */
import type { VaultInfo } from "../../core/vault/model.ts";
import { dateText, longTime } from "../../shared/i18n/time.ts";
import { LOCK_AFTER } from "../../shared/vault.ts";
import { useApp } from "../context.ts";
import { Button, Select, Setting, SettingsSection } from "../design/index.ts";
import { useVaultDoor } from "./provider.tsx";
import { useVault } from "./state.ts";
import { useMenu } from "./use-menu.tsx";

export function VaultSettings({ info }: { info: VaultInfo | null }) {
  const { t, preferences, setPreferences } = useApp();
  const { language, vaultLock } = preferences;
  const { unlocked, windowsHello } = useVault();
  const door = useVaultDoor();
  const [menu, openMenu] = useMenu();
  const lockName = (after: typeof vaultLock) => t(`settings.vault.lock.${after}`);
  return (
    <SettingsSection id="vault" title={t("settings.vault")} hint={t("settings.vault.none_hint")}>
      {info ? (
        <>
          <Setting label={t("settings.vault.lock_after")} hint={t("settings.vault.lock_hint")}>
            <Select
              label={t("settings.vault.lock_after")}
              value={lockName(vaultLock)}
              onOpen={(at) =>
                openMenu(
                  at,
                  t("settings.vault.lock_after"),
                  LOCK_AFTER.map((after) => ({
                    label: lockName(after),
                    checked: after === vaultLock,
                    run: () => setPreferences({ vaultLock: after }),
                  })),
                )
              }
            />
          </Setting>
          {windowsHello && (
            <Setting
              label={t("settings.vault.hello")}
              hint={t(info.hello ? "settings.vault.hello_on" : "settings.vault.hello_off")}
            >
              {!info.hello && <Button onClick={() => door.ask("hello_setup")}>{t("vault.hello_setup.confirm")}</Button>}
            </Setting>
          )}
          {!windowsHello && info.passwordChangedAt !== null && (
            <Setting
              label={t("settings.vault.master")}
              hint={t("settings.vault.master_changed", { when: longTime(language, info.passwordChangedAt) })}
            >
              <Button onClick={() => door.ask("change_master")}>{t("vault.change_ellipsis")}</Button>
            </Setting>
          )}
          {(windowsHello || info.recoveryMadeAt !== null) && (
            <Setting
              label={t("settings.vault.recovery")}
              hint={
                info.recoveryMadeAt === null
                  ? t("settings.vault.recovery_none")
                  : t("settings.vault.recovery_hint", { date: dateText(language, new Date(info.recoveryMadeAt)) })
              }
            >
              {!unlocked && info.recoveryMadeAt !== null && (
                <Button onClick={() => door.ask("recovery")}>{t("vault.unlock_recovery_ellipsis")}</Button>
              )}
              {windowsHello && (
                <Button onClick={() => door.ask(info.recoveryMadeAt === null ? "make_recovery" : "replace_recovery")}>
                  {t(info.recoveryMadeAt === null ? "vault.make_recovery_ellipsis" : "vault.replace_recovery_ellipsis")}
                </Button>
              )}
            </Setting>
          )}
          <Setting label={t("settings.vault.import")} hint={t("settings.vault.import_hint")}>
            <Button onClick={() => door.ask("import")}>{t("vault.import.choose")}</Button>
          </Setting>
        </>
      ) : (
        <Setting label={t("vault.none.title")}>
          <Button onClick={() => door.ask("create")}>{t("vault.create_ellipsis")}</Button>
        </Setting>
      )}
      {menu}
    </SettingsSection>
  );
}
