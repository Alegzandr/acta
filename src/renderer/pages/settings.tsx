import { useCallback, useEffect, useState } from "react";
import { LANGUAGES, THEMES } from "../../shared/preferences.ts";
import { useApp } from "../context.ts";
import { PageHead, Segmented, Setting, SettingsPage as SettingsScreen, SettingsSection } from "../design/index.ts";
import { VaultSettings } from "../vault/settings.tsx";
import { VoiceSettings } from "../voice/settings.tsx";
import { settingsSection } from "./settings-section.ts";

const LANGUAGE_NAMES = { en: "English", fr: "Français" };
const SECTIONS = ["appearance", "voice", "vault"] as const;

export function SettingsPage() {
  const { t, preferences, setPreferences } = useApp();
  const [current, setCurrent] = useState<string>(SECTIONS[0]);
  const show = useCallback((id: string) => {
    setCurrent(id);
    document.getElementById(`settings-${id}`)?.scrollIntoView({ block: "start" });
  }, []);
  const wanted = settingsSection.use();
  useEffect(() => {
    if (!wanted) return;
    show(wanted);
    settingsSection.set(null);
  }, [wanted, show]);
  return (
    <SettingsScreen
      head={<PageHead title={t("tree.settings")} />}
      sections={SECTIONS.map((id) => ({ id, title: t(id === "voice" ? "voice.settings.title" : `settings.${id}`) }))}
      current={current}
      onSection={show}
    >
      <SettingsSection id="appearance" title={t("settings.appearance")}>
        <Setting label={t("settings.theme")}>
          <Segmented
            label={t("settings.theme")}
            value={preferences.theme}
            options={THEMES.map((value) => ({ value, label: t(`settings.theme.${value}`) }))}
            onChange={(theme) => setPreferences({ theme })}
          />
        </Setting>
        <Setting label={t("settings.language")} hint={t("settings.language.hint")}>
          <Segmented
            label={t("settings.language")}
            value={preferences.language}
            options={LANGUAGES.map((value) => ({ value, label: LANGUAGE_NAMES[value] }))}
            onChange={(language) => setPreferences({ language })}
          />
        </Setting>
      </SettingsSection>
      <VoiceSettings />
      <VaultSettings />
    </SettingsScreen>
  );
}
