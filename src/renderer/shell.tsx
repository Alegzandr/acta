import { ArrowLeft, ArrowRight, PanelLeft, SquareTerminal } from "lucide-react";
import { useEffect } from "react";
import mark from "../../assets/icons/acta.png";
import { CopiesStatus } from "./attach/copies.tsx";
import { useAppCommands } from "./commands/app-commands.ts";
import { useKeys } from "./commands/hints.ts";
import { percent } from "./commands/registry.ts";
import { useSettingsCommands } from "./commands/settings-commands.ts";
import { runCommand } from "./commands/use-commands.ts";
import { useApp } from "./context.ts";
import { IconButton, Shell as ShellFrame, StatusBar, StatusItem, Titlebar } from "./design/index.ts";
import { useRowKeys } from "./list-keys.ts";
import { useMenuBar, useNativeMenus } from "./menus/menu-bar.tsx";
import { isFirstRun } from "./pages/first-run.tsx";
import { openPalette } from "./palette/open.ts";
import { projectOf, usePlaces } from "./places.ts";
import { useRepoCommands } from "./repo/commands.ts";
import { ClaudeStatus } from "./settings/claude-status.tsx";
import { undoFrom } from "./undo.ts";
import { updateReady } from "./update.ts";
import { UsageStatus } from "./usage-status.tsx";
import { RequestStatus, VaultStatus } from "./vault/status.tsx";
import { HandoffStatus } from "./web/status.tsx";
import { useWebCommands } from "./web/store.ts";
import { bench, currentHistory, isAreaSeen, isShown, step, toggleArea, windowed } from "./workbench/bench.ts";
import { switchView } from "./workbench/focus.ts";
import { useWorkbench } from "./workbench/workbench.tsx";
import { zoom } from "./zoom.ts";

export function Shell() {
  const app = useApp();
  const { info, t, route, go } = app;
  const keys = useKeys();
  const places = usePlaces();
  const { routes, at } = currentHistory(bench.use());
  windowed.use();
  const ready = updateReady.use();
  const { left, desk } = useWorkbench();
  useAppCommands();
  useWebCommands();
  useSettingsCommands();
  const mac = info.platform === "darwin";
  const { bar, layer } = useMenuBar();
  useNativeMenus();
  useRepoCommands();
  useRowKeys();
  const projectId = projectOf(route, places);
  useEffect(() => undoFrom(app, projectId), [app, projectId]);
  // Nowhere yet, a first launch or its page gone: the first project.
  const first = places.trees[0]?.project.id;
  useEffect(() => {
    if (!route && first !== undefined) go({ page: "project", id: first });
  }, [route, first, go]);

  return (
    <ShellFrame
      mark={mark}
      titlebar={
        <Titlebar
          mark={mac ? undefined : mark}
          {...(mac ? {} : bar)}
          aside={
            <IconButton
              icon={PanelLeft}
              label={t("area.left")}
              keys={keys("area.left")}
              pressed={isAreaSeen("left")}
              onClick={() => toggleArea("left")}
            />
          }
          navigation={
            <>
              <IconButton
                icon={ArrowLeft}
                label={t("cmd.back")}
                keys={keys("back")}
                disabled={at === 0}
                onClick={() => step(-1)}
              />
              <IconButton
                icon={ArrowRight}
                label={t("cmd.forward")}
                keys={keys("forward")}
                disabled={at >= routes.length - 1}
                onClick={() => step(1)}
              />
            </>
          }
          toggles={
            <IconButton
              icon={SquareTerminal}
              label={t("terminal.title")}
              keys={keys("view.toggle.terminal")}
              pressed={isShown("terminal")}
              onClick={() => switchView("terminal")}
            />
          }
          searchKeys={keys("palette")}
          onSearch={() => openPalette()}
        />
      }
      sidebar={isFirstRun(route, places) ? null : left}
      status={
        <StatusBar
          end={
            <>
              <ZoomStatus />
              {ready && <StatusItem onClick={() => runCommand("update.restart")}>{t("update.ready")}</StatusItem>}
              {info.updated && !ready && (
                <StatusItem gives="version" onClick={() => runCommand("release_notes")}>
                  {t("update.done", { version: info.version })}
                </StatusItem>
              )}
            </>
          }
        >
          <ClaudeStatus />
          <HandoffStatus />
          <RequestStatus />
          <VaultStatus />
          <CopiesStatus />
          <UsageStatus />
        </StatusBar>
      }
    >
      {desk}
      {layer}
    </ShellFrame>
  );
}

/** Only while it is not 100%. A click goes back there. */
function ZoomStatus() {
  const { t, preferences, setPreferences } = useApp();
  const { applied } = zoom.use();
  if (applied === 100) return null;
  const { zoom: chosen } = preferences;
  const tooltip =
    applied < chosen
      ? t("zoom.limited", { chosen: percent(t, chosen), applied: percent(t, applied) })
      : t("zoom.status.tip");
  return (
    <StatusItem tooltip={tooltip} onClick={() => setPreferences({ zoom: 100 })}>
      {t("zoom.status", { value: percent(t, applied) })}
    </StatusItem>
  );
}
