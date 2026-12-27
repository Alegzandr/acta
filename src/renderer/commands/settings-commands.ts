/** The commands of what is set once, in Settings. */

import { PROXY_MODES } from "../../shared/network.ts";
import { TEXT_SIZES } from "../../shared/preferences.ts";
import { onlyAgent, tellsUsage } from "../../shared/providers.ts";
import { act } from "../act.ts";
import { useApp } from "../context.ts";
import { useQuery } from "../data.ts";
import { exchangeDialog, startImport } from "../exchange/state.ts";
import { useActiveProject } from "../places.ts";
import { checks, isTesting, openSettings, setupDialog, setups, testNetwork } from "../settings/state.ts";
import { useVaultDoor } from "../vault/provider.tsx";
import { useVault } from "../vault/state.ts";
import { type CommandHandler, choice, useCommands } from "./use-commands.ts";

export function useSettingsCommands(): void {
  const app = useApp();
  const { info, preferences, setPreferences } = app;
  const { providers, keepClaudeVersion, newConversations, flashWaiting, hideUsage, textSize } = preferences;
  const door = useVaultDoor();
  const { unlocked, windowsHello } = useVault();
  const vault = useQuery("vault.info", null).data;
  const proxy = useQuery("network.proxy", null).data;
  const when = (applies: boolean, run: () => void): CommandHandler | undefined => (applies ? { run } : undefined);
  const usage = providers.some(tellsUsage);
  const claude = providers.includes("claude");
  const windows = info.platform === "win32";
  const recovery = vault != null && vault.recoveryMadeAt !== null;

  const setup = setups.use();
  const only = onlyAgent(providers);

  useCommands({
    // With several, Settings has them side by side.
    "claude.setup": {
      run: () => (only ? setupDialog.set({ ask: "install", agent: only }) : openSettings(app, "claude")),
      disabled: only !== null && !setup[only]?.cli,
    },
    ...choice("text_size", TEXT_SIZES, textSize, (size) => setPreferences({ textSize: size })),
    "profile.name": { run: () => openSettings(app, "profile", "settings-profile-name") },
    "profile.job_title": { run: () => openSettings(app, "profile", "settings-profile-job") },
    "claude_update.on": when(claude && keepClaudeVersion, () => setPreferences({ keepClaudeVersion: false })),
    "claude_update.off": when(claude && !keepClaudeVersion, () => setPreferences({ keepClaudeVersion: true })),
    "resume.on": when(newConversations, () => setPreferences({ newConversations: false })),
    "resume.off": when(!newConversations, () => setPreferences({ newConversations: true })),
    "flash.on": when(windows && !flashWaiting, () => setPreferences({ flashWaiting: true })),
    "flash.off": when(windows && flashWaiting, () => setPreferences({ flashWaiting: false })),
    "usage.on": when(usage && hideUsage, () => setPreferences({ hideUsage: false })),
    "usage.off": when(usage && !hideUsage, () => setPreferences({ hideUsage: true })),
    "vault.recovery": when(recovery && !unlocked, () => door.ask("recovery")),
    "vault.replace_recovery": when(recovery && windowsHello, () => door.ask("replace_recovery")),
    "vault.make_recovery": when(vault != null && !recovery && windowsHello, () => door.ask("make_recovery")),
    "vault.change_master": when(vault?.passwordChangedAt != null && !windowsHello, () => door.ask("change_master")),
    "vault.settings": { run: () => openSettings(app, "vault") },
    ...(proxy && choice("proxy", PROXY_MODES, proxy.mode, (mode) => void act(app, "network.change", { mode }))),
    "network.test": {
      run() {
        openSettings(app, "network");
        testNetwork(providers);
      },
      disabled: isTesting(checks.use()),
    },
    "data.export": { run: () => exchangeDialog.set({ kind: "backup" }) },
    "data.handover": { run: () => exchangeDialog.set({ kind: "handover" }), disabled: useActiveProject() === null },
    "data.client": { run: () => exchangeDialog.set({ kind: "client" }), disabled: useActiveProject() === null },
    "data.import": { run: () => void startImport() },
    "data.snapshot": { run: () => exchangeDialog.set({ kind: "snapshots" }) },
    about: { run: () => openSettings(app, "about") },
  });
}
