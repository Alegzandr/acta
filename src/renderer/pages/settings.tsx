import { LANGUAGES, THEMES } from "../../shared/preferences.ts";
import { useApp } from "../context.ts";
import { Column, Page, PageHead, Region, Segmented } from "../design/index.ts";

const LANGUAGE_NAMES = { en: "English", fr: "Français" };

export function SettingsPage() {
  const { t, preferences, setPreferences } = useApp();
  return (
    <Page head={<PageHead title={t("tree.settings")} />}>
      <Column scroll>
        <Region title={t("settings.theme")}>
          <Segmented
            label={t("settings.theme")}
            value={preferences.theme}
            options={THEMES.map((value) => ({ value, label: t(`settings.theme.${value}`) }))}
            onChange={(theme) => setPreferences({ theme })}
          />
        </Region>
        <Region title={t("settings.language")}>
          <Segmented
            label={t("settings.language")}
            value={preferences.language}
            options={LANGUAGES.map((value) => ({ value, label: LANGUAGE_NAMES[value] }))}
            onChange={(language) => setPreferences({ language })}
          />
        </Region>
      </Column>
    </Page>
  );
}
