/** The menu of a project, an epic or a topic in a list, in the order of menus.md 4.10.6. */
import { type Owner, ownerId } from "../../core/model.ts";
import { instancesOf, PER_PAGE_MAX } from "../../shared/sessions.ts";
import { iconOf } from "../commands/icons.ts";
import { useCommandItem } from "../commands/menu-item.ts";
import { useApp } from "../context.ts";
import { exchangeDialog } from "../exchange/state.ts";
import { ownerRoute } from "../places.ts";
import { startSession, useSessions } from "../sessions.ts";
import type { MenuAction } from "../vault/use-menu.tsx";

/** What the list does to its row. What it leaves out is not in the menu. */
interface RowActs {
  newTopic?: (() => void) | undefined;
  status?: MenuAction[] | undefined;
  priority?: MenuAction[] | undefined;
  due(): void;
  report?: (() => void) | undefined;
  copyId?: () => void;
  rename(): void;
  epics?: MenuAction[] | undefined;
  remove(): void;
}

export function useRecordMenu(): (owner: Owner, acts: RowActs) => MenuAction[] {
  const { t, go } = useApp();
  const item = useCommandItem();
  const { instances } = useSessions();
  return (owner, { newTopic, status, priority, due, report, copyId, rename, epics, remove }) => {
    const page = ownerId(owner);
    const route = ownerRoute(owner);
    const full = instancesOf(instances, page).length >= PER_PAGE_MAX;
    return [
      { label: t("common.open"), icon: iconOf("tab.open"), run: () => go(route) },
      item("record.open_new_tab", { run: () => go(route, { newTab: true }) }),
      "line",
      ...(newTopic ? [item("topic.new", { run: newTopic })] : []),
      ...(status ? [item("record.status", { submenu: status })] : []),
      ...(priority ? [item("record.priority", { submenu: priority })] : []),
      item("record.due", { run: due }),
      ...(report ? [item("record.report", { run: report })] : []),
      ...(copyId ? [item("record.copy_id", { run: copyId })] : []),
      "line",
      item("claude.start", {
        // Its terminal follows the page in front.
        run() {
          go(route);
          void startSession(page);
        },
        keyless: true,
        ...(full && { disabled: true, why: t("tool.limit", { n: PER_PAGE_MAX }) }),
      }),
      "line",
      item("data.handover", {
        detail: t("cmd.handover_hint"),
        run: () => exchangeDialog.set({ kind: "handover", record: owner }),
      }),
      ...(owner.level === "project"
        ? [
            item("data.client", {
              detail: t("cmd.client_hint"),
              run: () => exchangeDialog.set({ kind: "client", projectId: owner.id }),
            }),
          ]
        : []),
      "line",
      item("record.rename", { run: rename }),
      ...(epics ? [item("record.move", { submenu: epics })] : []),
      "line",
      item("record.delete", { run: remove }),
    ];
  };
}
