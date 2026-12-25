/** The vault in the status bar: open or locked. Nothing before there is a vault. */
import { Lock, LockOpen } from "lucide-react";
import { clockTime } from "../../shared/i18n/time.ts";
import { iconOf } from "../commands/icons.ts";
import { useApp } from "../context.ts";
import { useQuery } from "../data.ts";
import { StatusItem } from "../design/index.ts";
import { useVaultDoor } from "./provider.tsx";
import { useVault, vaultCall } from "./state.ts";
import { useMenu } from "./use-menu.tsx";

export function VaultStatus() {
  const { t, go } = useApp();
  const { unlocked, locksAt } = useVault();
  const door = useVaultDoor();
  const [menu, openMenu] = useMenu();
  if (!useQuery("vault.info", null).data) return null;
  if (!unlocked) {
    return (
      <StatusItem icon={Lock} tooltip={t("cmd.vault_unlock")} onClick={() => door.unlock()}>
        {t("vault.status.locked")}
      </StatusItem>
    );
  }
  return (
    <>
      <StatusItem
        icon={LockOpen}
        tooltip={
          locksAt === null ? t("vault.status.locks_quit") : t("vault.status.locks_at", { time: clockTime(locksAt) })
        }
        onClick={(at) =>
          openMenu(at, t("vault.title"), [
            { label: t("vault.lock"), icon: iconOf("vault.lock"), run: () => void vaultCall("lock", null) },
            { label: t("cmd.vault_go"), icon: iconOf("go.vault"), run: () => go({ page: "vault", id: null }) },
          ])
        }
      >
        {t("vault.status.unlocked")}
      </StatusItem>
      {menu}
    </>
  );
}
