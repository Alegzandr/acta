/** The vault in the status bar: open or locked. Nothing before there is a vault. */
import { KeyRound, Lock, LockOpen } from "lucide-react";
import { named } from "../../shared/i18n/index.ts";
import { clockTime } from "../../shared/i18n/time.ts";
import { activeTab, isPageTab } from "../../shared/layout.ts";
import { iconOf } from "../commands/icons.ts";
import { useApp } from "../context.ts";
import { useQuery } from "../data.ts";
import { StatusItem } from "../design/index.ts";
import { bench, drawnGroups, windowed } from "../workbench/bench.ts";
import { showAsk } from "./approval.tsx";
import { useVaultDoor } from "./provider.tsx";
import { isShownOn, vaultAsks } from "./requests.ts";
import { useVault, vaultCall } from "./state.ts";
import { useMenu } from "./use-menu.tsx";

/** An agent waits for an answer that no page on screen shows. A click goes there. */
export function RequestStatus() {
  const { t, go } = useApp();
  const { layout, histories } = bench.use();
  const { asks } = vaultAsks.use();
  const shown = drawnGroups(layout, windowed.use()).map((group) => {
    const tab = activeTab(group);
    const history = tab && isPageTab(tab) ? histories[tab] : undefined;
    return history?.routes[history.at] ?? null;
  });
  const hidden = asks.filter((ask) => !ask.late && !shown.some((route) => isShownOn(ask, route)));
  const [first] = hidden;
  if (!first) return null;
  return (
    <StatusItem icon={KeyRound} tone="warning" tooltip={t("cmd.vault_request_show")} onClick={() => showAsk(first, go)}>
      {hidden.length > 1
        ? t("vault.status.requests", { n: hidden.length })
        : t("vault.status.asking", named(first.agent))}
    </StatusItem>
  );
}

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
