/** The commands of the app itself, which apply wherever the focus is. */
import { Bot, UserRound } from "lucide-react";
import {
  canSplitActive,
  canSplitOff,
  focusedPage,
  focusedTab,
  isPageTab,
  isPageView,
  locate,
  type PageView,
  type Place,
  pageTabs,
  SIDES,
  type Side,
  setAreaSize,
  setShares,
  VIEWS,
  type ViewId,
  viewTab,
} from "../../shared/layout.ts";
import { LANGUAGES, TERMINAL_TEXT_SIZES, THEMES, ZOOMS } from "../../shared/preferences.ts";
import { ABOUT, isProvider, onlyAgent } from "../../shared/providers.ts";
import { zoomIn, zoomOut } from "../../shared/zoom.ts";
import { openCapture } from "../capture/open.ts";
import { type AppContext, useApp } from "../context.ts";
import { call, useQuery } from "../data.ts";
import { openGuide } from "../guide/open.ts";
import { useFill } from "../imports/fill.ts";
import { openImports, undoDialog } from "../imports/state.ts";
import { findDuplicates, reviewMemories, showKnowledge } from "../knowledge/actions.ts";
import { documentFromFile, ownerHere } from "../knowledge/new-document.tsx";
import { openPalette } from "../palette/open.ts";
import { details } from "../people.ts";
import { pick } from "../pick.tsx";
import { useActiveProject, usePlaces } from "../places.ts";
import { openQuestions } from "../questions/open.ts";
import { useSessionPage } from "../session-page.ts";
import { startReview, startSession } from "../sessions.ts";
import { startFromFolder } from "../start-folder.ts";
import { canRedo, canUndo, redo, undo, undoThis } from "../undo.ts";
import { restartToUpdate, updateReady } from "../update.ts";
import { useRequestCommands } from "../vault/approval.tsx";
import { pickEntry } from "../vault/entry-actions.ts";
import { useVaultDoor } from "../vault/provider.tsx";
import { useVault, vaultCall } from "../vault/state.ts";
import {
  bench,
  change,
  closeOthers,
  closeTab,
  currentHistory,
  cycleTab,
  isAreaSeen,
  isShown,
  join,
  lastLayoutChange,
  moveToGroup,
  pageRoute,
  reopenTab,
  setWindowed,
  split,
  splitOffView,
  step,
  toggleArea,
  windowed,
} from "../workbench/bench.ts";
import { focusArea, focusGroupAt, focusPage, focusView, groupInFocus, toggleView } from "../workbench/focus.ts";
import { useMoves } from "../workbench/moves.ts";
import { useNewRecords } from "../workbench/new-records.ts";
import { hasView } from "../workbench/views.ts";
import { zoom } from "../zoom.ts";
import { type CommandHandler, type CommandHandlers, choice, useCommands } from "./use-commands.ts";

/** What one press of "Grow area" adds, in the page's pixels. */
const GROW = 40;
const RELEASES = "https://github.com/Alegzandr/acta/releases";

export function useAppCommands(): void {
  const app = useApp();
  const { preferences, setPreferences, go, route } = app;
  const projectId = useActiveProject();
  const places = usePlaces();
  const records = useNewRecords();
  const moves = useMoves();
  const door = useVaultDoor();
  const { unlocked } = useVault();
  const requests = useRequestCommands();
  const hasVault = Boolean(useQuery("vault.info", null).data);
  const ready = updateReady.use();
  const hasImports = (useQuery("imports.total", null).data ?? 0) > 0;
  const toUndo = useQuery("imports.toUndo", { id: projectId ?? 0 }).data ?? null;
  const fill = useFill(app, projectId);
  const state = bench.use();
  windowed.use();
  const { applied, limit } = zoom.use();
  const { layout } = state;
  const { routes, at } = currentHistory(state);
  const tab = focusedPage(layout);
  // A view in front of the page is what one closes.
  const front = focusedTab(layout);
  const lonely = pageTabs(layout).length === 1;
  const alone = (layout.page.groups[layout.focused]?.tabs.length ?? 0) < 2;
  const page = useSessionPage();
  const inProject = (run: (id: number) => void) => (projectId === null ? undefined : { run: () => run(projectId) });

  /** With no project at all, what needs one starts by making it. */
  const noProject = places.known && places.trees.length === 0;
  const start = { run: () => void startFromFolder(app) };

  const chooseAgent = () =>
    pick({
      label: app.t("tool.choose_agent"),
      rows: preferences.providers.map((agent) => ({ id: agent, title: ABOUT[agent].name, icon: Bot })),
      onPick: (agent) => isProvider(agent) && void startSession(page, undefined, agent),
    });

  useCommands({
    "topic.new": { run: records.newTopic },
    "epic.new": records.hasProject ? { run: records.newEpic } : undefined,
    "project.new": { run: records.newProject },
    "kb.from_file": inProject((id) => void ownerHere(route, id).then((owner) => documentFromFile(app, owner, id))),
    capture: noProject ? start : inProject(() => openCapture()),
    "tab.close": front && {
      run() {
        closeTab(front);
        setTimeout(focusLeftover);
      },
      disabled: lonely && isPageTab(front),
    },
    "tab.close_others": tab && { run: () => closeOthers(tab), disabled: lonely },
    "tab.reopen": { run: reopenTab, disabled: state.closed.length === 0 },
    "tab.next": { run: () => cycleTab(1), disabled: alone },
    "tab.previous": { run: () => cycleTab(-1), disabled: alone },
    settings: { run: () => go({ page: "settings" }) },
    quit: { run: () => window.close() },
    undo: {
      run: undo,
      // Asked when it is read: a change made elsewhere draws nothing here.
      get disabled() {
        return !canUndo();
      },
    },
    redo: {
      run: redo,
      get disabled() {
        return !canRedo();
      },
    },

    ...areaCommands(),
    ...viewCommands(moves, projectId === null ? null : (view) => go(pageRoute(view, projectId))),
    "layout.split_right": { run: () => void split("row"), disabled: !canSplitActive(layout, "row") },
    "layout.split_down": { run: () => void split("column"), disabled: !canSplitActive(layout, "column") },
    "layout.join": { run: () => void join(), disabled: layout.page.groups.length < 2 },
    "layout.tab_next_group": { run: () => void moveToGroup(1), disabled: layout.page.groups.length < 2 },
    "layout.tab_prev_group": { run: () => void moveToGroup(-1), disabled: layout.page.groups.length < 2 },
    "layout.maximize": { run: maximize },
    "layout.grow": { run: () => grow(GROW) },
    "layout.shrink": { run: () => grow(-GROW) },
    "layout.undo": {
      run() {
        const last = lastLayoutChange();
        if (last) undoThis(last);
      },
      get disabled() {
        return lastLayoutChange() === null;
      },
    },
    "layout.reset": { run: moves.reset },

    ...choice("theme", THEMES, preferences.theme, (theme) => setPreferences({ theme })),
    ...choice("language", LANGUAGES, preferences.language, (language) => setPreferences({ language })),
    ...choice(
      "zoom",
      ZOOMS.filter((value) => value <= limit),
      applied,
      (chosen) => setPreferences({ zoom: chosen }),
    ),
    // From what is shown: a step the window has no room for is not counted twice.
    "zoom.in": zoomTo(zoomIn(applied, limit)),
    "zoom.out": zoomTo(zoomOut(applied)),
    "zoom.reset": zoomTo(preferences.zoom === 100 ? undefined : 100),
    "terminal.larger": { run: () => sizeTerminal(1) },
    "terminal.smaller": { run: () => sizeTerminal(-1) },

    palette: { run: () => openPalette() },
    "go.topic": { run: () => openPalette("topics") },
    "go.project": noProject ? start : { run: () => openPalette("projects") },
    "go.week": places.trees.length > 0 ? { run: () => go({ page: "week" }) } : undefined,
    "go.inbox": inProject((id) => go({ page: "inbox", id })),
    "go.knowledge": inProject((id) => go(pageRoute("knowledge", id))),
    "kb.review": inProject((id) => reviewMemories(go, id)),
    "kb.find_duplicates": inProject((id) => void findDuplicates(app, id)),
    "kb.inactive": inProject((id) => showKnowledge(go, id, { chip: "inactive" })),
    "go.kb_entry": { run: () => openPalette("knowledge") },
    "go.questions": inProject((id) => go({ page: "questions", owner: { level: "project", id } })),
    "go.contacts": { run: () => go({ page: "contacts" }) },
    "go.contact": { run: () => void pickContact(app) },
    "go.imports": hasImports ? { run: () => openImports({ go }) } : undefined,
    "imports.undo": toUndo === null ? undefined : { run: () => undoDialog.set(toUndo) },
    "go.trash": { run: () => go({ page: "trash" }) },
    "overview.to_check": inProject((id) => showKnowledge(go, id, { chip: "to_check" })),
    "overview.questions_late": inProject((id) => openQuestions(go, { level: "project", id }, "overdue")),
    "go.vault": { run: () => go({ page: "vault", id: null }) },
    "vault.entry_go": hasVault ? { run: () => void pickEntry(app) } : undefined,
    back: { run: () => step(-1), disabled: at === 0 },
    forward: { run: () => step(1), disabled: at >= routes.length - 1 },
    "focus.projects": { run: () => void focusView("projects") },
    "focus.page": { run: focusPage },
    "focus.terminal": { run: () => void focusView("terminal") },
    "focus.chat": hasView("chat") ? { run: () => void focusView("chat") } : undefined,
    "area.next": { run: () => focusArea(1) },
    "area.previous": { run: () => focusArea(-1) },

    "claude.start": page === null ? undefined : { run: () => void startSession(page) },
    "claude.start_with": onlyAgent(preferences.providers) === null ? { run: chooseAgent } : undefined,
    "codex.review":
      page !== null && preferences.providers.includes("codex") ? { run: () => void startReview(page) } : undefined,
    "claude.fill": fill?.ready ? { run: () => void fill.run() } : undefined,
    "claude.free_new": { run: () => void startSession(null) },
    "vault.lock": hasVault && unlocked ? { run: () => void vaultCall("lock", null) } : undefined,
    "vault.unlock": hasVault && !unlocked ? { run: () => door.unlock() } : undefined,
    "vault.import": hasVault ? { run: () => door.ask("import") } : undefined,
    "vault.create": hasVault ? undefined : { run: () => door.ask("create") },

    ...requests,

    guide: { run: () => openGuide(go) },
    shortcuts: { run: () => go({ page: "shortcuts" }) },
    "update.restart": ready ? { run: () => void restartToUpdate(app) } : undefined,
    release_notes: { run: () => void window.acta.openLink(RELEASES) },
  });

  function sizeTerminal(by: number): void {
    const { min, max } = TERMINAL_TEXT_SIZES;
    setPreferences((p) => ({ terminalTextSize: Math.min(max, Math.max(min, p.terminalTextSize + by)) }));
  }
  function zoomTo(next: number | undefined): CommandHandler {
    return { run: () => next !== undefined && setPreferences({ zoom: next }), disabled: next === undefined };
  }
}

async function pickContact({ t, go, toast }: AppContext): Promise<void> {
  const all = await call("people.contacts", null);
  if (!("ok" in all)) return toast(t("page.load_failed"), "error");
  pick({
    ...{ label: t("cmd.contact_go"), message: t("contacts.empty") },
    rows: all.ok.map(({ contact }) => ({
      ...{ id: String(contact.id), icon: UserRound, title: contact.name, detail: details(contact) },
    })),
    onPick: (id) => go({ page: "contact", id: Number(id) }),
  });
}

const focusLeftover = () => document.activeElement === document.body && focusPage();
const areaCommands = (): CommandHandlers =>
  Object.fromEntries(
    SIDES.map((side) => [
      `area.${side}`,
      {
        checked: isAreaSeen(side),
        run() {
          toggleArea(side);
          // What had the focus may have gone with the area.
          setTimeout(focusLeftover);
        },
      },
    ]),
  );

/** `openPage`: null with no project whose page could be opened. */
function viewCommands(
  moves: ReturnType<typeof useMoves>,
  openPage: ((view: PageView) => void) | null,
): CommandHandlers {
  const { layout } = bench.get();
  const handlers: CommandHandlers = {};
  for (const view of VIEWS.filter(hasView)) {
    const placed = locate(layout, viewTab(view))?.place;
    const place = placed ?? (isPageView(view) ? "page" : null);
    handlers[`view.toggle.${view}`] = {
      checked: isShown(view),
      // While it is a page, it is shown as one.
      run: () => void (toggleView(view) || (isPageView(view) && openPage?.(view))),
      disabled: isPageView(view) && !placed && !openPage,
    };
    for (const to of [...SIDES, "page" as const]) handlers[`view.${to}.${view}`] = moving(moves, view, to, place);
    handlers[`view.split.${view}`] = { run: () => void splitOffView(view), disabled: !canSplitOff(layout, view) };
  }
  return handlers;
}
const moving = (moves: ReturnType<typeof useMoves>, view: ViewId, to: Side | "page", at: Place | null) => ({
  run: () => moves.moveView(view, to),
  disabled: at === to,
});

/** The group that has the focus covers the rest of the window, or lets it be seen again. */
function maximize(): void {
  const { place, index } = groupInFocus();
  setWindowed({ maximized: windowed.get().maximized ? null : { place, group: index } });
  // It is drawn anew, in another place.
  setTimeout(focusGroupAt, 0, place, index);
}

/** The side area that has the focus, or a page group among its neighbours. */
function grow(by: number): void {
  const { layout } = bench.get();
  const { place, index, element } = groupInFocus();
  if (place !== "page") {
    // From what is seen: the window may have no room for all of the size chosen.
    const area = element?.closest<HTMLElement>("[data-side]");
    const chosen = layout[place].size;
    const drawn = (place === "bottom" ? area?.offsetHeight : area?.offsetWidth) || chosen;
    // Growing never lowers a chosen size that the window has no room for.
    const size = by > 0 ? Math.max(chosen, drawn + by) : drawn + by;
    return void change(setAreaSize(layout, place, size), "grow");
  }
  const { shares, direction, groups } = layout.page;
  const box = element?.closest(".w-groups");
  const extent = (direction === "row" ? box?.clientWidth : box?.clientHeight) ?? 0;
  const own = shares[index];
  if (groups.length < 2 || extent === 0 || own === undefined) return;
  const next = Math.min(0.8, Math.max(0.2, own + by / extent));
  const rest = (1 - next) / (1 - own);
  const shared = shares.map((share, i) => (i === index ? next : share * rest));
  change(setShares(layout, "page", shared), "grow");
}
