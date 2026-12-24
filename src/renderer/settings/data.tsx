/** Settings, "Data" and "About". */
import type { StoredData } from "../../core/api.ts";
import { sizeText } from "../../shared/i18n/size.ts";
import { runCommand } from "../commands/use-commands.ts";
import { useApp } from "../context.ts";
import { useQuery } from "../data.ts";
import { Button, Setting, SettingsSection } from "../design/index.ts";

export function DataSettings({ stored }: { stored: StoredData }) {
  const { t, info, preferences, go } = useApp();
  const trash = useQuery("trash.list", {}).data;
  const { files, path } = stored;
  const manager = info.platform === "win32" ? "w" : info.platform === "darwin" ? "m" : "l";
  return (
    <SettingsSection id="data" title={t("settings.data")}>
      <Setting label={t("tree.trash")} hint={trash && t("settings.trash_count", { n: trash.total })}>
        <Button onClick={() => go({ page: "trash" })}>{t("common.open")}</Button>
      </Setting>
      <Setting
        label={t("settings.database")}
        hint={
          <>
            <div className="a-path">{path}</div>
            {files.files > 0 && (
              <div>
                {t("settings.attachments", {
                  size: sizeText(preferences.language, files.bytes),
                  count: t("attach.count", { n: files.files }),
                })}
              </div>
            )}
          </>
        }
      >
        <Button onClick={() => void window.acta.showDatabase()}>{t(`folders.show.${manager}`)}</Button>
      </Setting>
    </SettingsSection>
  );
}

export function AboutSettings() {
  const { t, info, go } = useApp();
  return (
    <SettingsSection id="about" title={t("settings.about")}>
      <Setting label={t("statusbar.version", { version: info.version })}>
        <Button onClick={() => runCommand("release_notes")}>{t("settings.release_notes")}</Button>
      </Setting>
      <Setting label={t("cmd.shortcuts")}>
        <Button onClick={() => go({ page: "shortcuts" })}>{t("common.open")}</Button>
      </Setting>
      <Setting label={t("settings.licences")} hint={t("settings.licences.hint_linux")} />
    </SettingsSection>
  );
}
