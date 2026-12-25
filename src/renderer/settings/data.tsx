/** Settings, "Data" and "About". */
import type { StoredData } from "../../core/api.ts";
import { daysBetween } from "../../core/date.ts";
import type { Translate } from "../../shared/i18n/index.ts";
import { sizeText } from "../../shared/i18n/size.ts";
import { clockTime, dateTime, isSameDay } from "../../shared/i18n/time.ts";
import { runCommand } from "../commands/use-commands.ts";
import { useApp } from "../context.ts";
import { useQuery } from "../data.ts";
import { Button, Setting, SettingsSection } from "../design/index.ts";
import { exchangeDialog, startImport } from "../exchange/state.ts";
import { today } from "../format.ts";

/** "today", "12 days ago". */
function daysAgo(t: Translate, at: number): string {
  const days = daysBetween(today(new Date(at)), today());
  return days <= 0 ? t("time.today_word") : t("time.days", { n: days });
}

export function DataSettings({ stored }: { stored: StoredData }) {
  const { t, info, preferences, go } = useApp();
  const trash = useQuery("trash.list", {}).data;
  const imports = useQuery("imports.total", null).data ?? 0;
  const exported = useQuery("backup.lastAt", null).data;
  const { language } = preferences;
  const { files, path } = stored;
  const manager = info.platform === "win32" ? "w" : info.platform === "darwin" ? "m" : "l";
  return (
    <SettingsSection id="data" title={t("settings.data")}>
      <Setting
        label={t("export.title")}
        hint={
          exported === undefined
            ? undefined
            : exported === null
              ? t("settings.export.never")
              : t("settings.export.last", { days: daysAgo(t, exported) })
        }
      >
        <Button onClick={() => exchangeDialog.set({ kind: "backup" })}>{t("cmd.export")}</Button>
      </Setting>
      <Setting label={t("import.confirm")}>
        <Button onClick={() => void startImport()}>{t("cmd.import")}</Button>
      </Setting>
      {stored.newest !== null && (
        <Setting
          label={t("settings.snapshots")}
          hint={
            isSameDay(stored.newest, Date.now())
              ? t("settings.snapshots.today", { n: stored.snapshots, time: clockTime(stored.newest) })
              : t("settings.snapshots.older", { n: stored.snapshots, datetime: dateTime(language, stored.newest) })
          }
        >
          <Button variant="ghost" onClick={() => exchangeDialog.set({ kind: "eraseSnapshots" })}>
            {t("snapshots.erase")}
          </Button>
          <Button onClick={() => exchangeDialog.set({ kind: "snapshots" })}>{t("cmd.snapshot")}</Button>
        </Setting>
      )}
      <Setting label={t("tree.trash")} hint={trash && t("settings.trash_count", { n: trash.total })}>
        <Button onClick={() => go({ page: "trash" })}>{t("common.open")}</Button>
      </Setting>
      {imports > 0 && (
        <Setting label={t("imports.title")} hint={t("imports.count", { n: imports })}>
          <Button onClick={() => go({ page: "imports" })}>{t("common.open")}</Button>
        </Setting>
      )}
      <Setting
        label={t("settings.database")}
        hint={
          <>
            <div className="a-path">{path}</div>
            {files.files > 0 && (
              <div>
                {t("settings.attachments", {
                  size: sizeText(language, files.bytes),
                  count: t("attach.count", { n: files.files }),
                })}
              </div>
            )}
          </>
        }
      >
        <Button onClick={() => void window.acta.showDatabase()}>{t(`folders.show.${manager}`)}</Button>
      </Setting>
      <Setting label={t("settings.reset.label")}>
        <Button onClick={() => exchangeDialog.set({ kind: "reset" })}>{t("settings.reset")}</Button>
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
