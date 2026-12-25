/** Settings, "Working folders": the one place that lists what is not found, across projects. Absent when all are there. */
import { useCallback, useEffect, useState } from "react";
import type { LostFolder } from "../../core/folder-disk.ts";
import { ownerId } from "../../core/model.ts";
import { useApp } from "../context.ts";
import { call, useQuery } from "../data.ts";
import { Button, Setting, SettingsSection } from "../design/index.ts";
import { relocate, relocateOthers, type SameMove } from "../folders/actions.ts";
import { SameMoveNotice } from "../folders/same-move.tsx";
import { usePlaces } from "../places.ts";
import { useLive } from "../repo/live.ts";

const DISK_MS = 10_000;

/** Null until the disk has answered. */
export function useLostFolders(): LostFolder[] | null {
  const [lost, setLost] = useState<LostFolder[] | null>(null);
  const folders = useQuery("folders.all", null).data;
  const read = useCallback(async () => {
    const result = await call("folders.lost", null);
    setLost("ok" in result ? result.ok : []);
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: another list is another reading
  useEffect(() => void read(), [read, folders]);
  useLive(DISK_MS, read);
  return lost;
}

export function FolderSettings({ lost }: { lost: LostFolder[] }) {
  const app = useApp();
  const { t } = app;
  const places = usePlaces();
  const [others, setOthers] = useState<SameMove | null>(null);
  const locate = async ({ folder }: LostFolder) => {
    const path = await window.acta.pickFolder();
    if (path) setOthers(await relocate(app, places, { folder, origin: folder.owner }, path, folder.owner));
  };
  return (
    <SettingsSection id="folders" title={t("settings.folders")} hint={t("settings.not_found")}>
      {others && (
        <SameMoveNotice
          move={others}
          onApply={() => {
            relocateOthers(app, others);
            setOthers(null);
          }}
          onDismiss={() => setOthers(null)}
        />
      )}
      {lost.map((one) => (
        <Setting
          key={one.folder.id}
          check="missing"
          label={one.folder.path}
          hint={`${ownerId(one.folder.owner)} ${one.title}`}
        >
          <Button onClick={() => void locate(one)}>{t("folders.locate")}</Button>
        </Setting>
      ))}
    </SettingsSection>
  );
}
