/**
 * What the seven menus hold (docs/design/menus.md 4.10.5), for the menu bar
 * drawn on Windows and Linux and for the system's own on macOS. A command that
 * does not apply now is shown disabled; one that does not exist here, such as
 * the chat outside Windows, is not shown.
 */
import { PRIORITIES, STATUSES } from "../../core/model.ts";
import type { Key, Translate } from "../../shared/i18n/index.ts";
import { VIEWS } from "../../shared/layout.ts";
import { THEMES, ZOOMS } from "../../shared/preferences.ts";
import type { Route } from "../../shared/route.ts";
import { iconOf } from "../commands/icons.ts";
import { commandOf, MENUS, type MenuId, menuLabel } from "../commands/registry.ts";
import type { CommandHandler } from "../commands/use-commands.ts";
import type { MenuEntry } from "../design/index.ts";

type Item = "line" | string | { id: string; label: Key; items: Item[]; keysOf?: string };

/** Absent, not disabled, while nothing answers them: they belong to a system, a state or a page. */
const ONLY_WHEN_THERE = new Set([
  ...["vault.new", "vault.entry_go", "vault.lock", "vault.unlock", "vault.create", "vault.import"],
  ...["vault.request_show", "vault.request_allow", "vault.request_allow_session", "vault.request_deny"],
  ...["view.toggle.chat", "view.toggle.agent_browser", "focus.chat"],
  ...["chat.new", "chat.browser", "chat.sign_out", "browser.new", "browser.devtools", "browser.clear"],
  ...[
    "kb.keep_both",
    "kb.replace",
    "kb.history",
    "kb.edit",
    "kb.restore",
    "kb.to_memory",
    "kb.to_document",
    "dictate",
    "dictate.stop",
    "claude.setup",
  ],
  ...["claude.start_with", "codex.review"],
  ...["claude.fill", "go.imports"],
  ...["viewer.find", "viewer.go_to_line", "viewer.source", "viewer.rendered", "viewer.fit", "viewer.actual"],
  ...["overview.to_check", "voice.settings", "update.restart", ...ZOOMS.map((zoom) => `zoom.${zoom}`)],
]);
/** One line for two commands: the first while the second does not answer. */
const INSTEAD: Record<string, string> = { dictate: "dictate.stop" };

const FILE: Item[] = [
  ...["topic.new", "epic.new", "project.new", "contact.new", "vault.new", "kb.from_file", "line"],
  ...["capture", "transcript.add", "file.attach", "line"],
  ...["data.export", "data.import", "data.handover", "data.client", "data.snapshot", "line"],
  ...["tab.close", "tab.close_others", "tab.reopen"],
];
const EDIT: Item[] = [
  ...["undo", "redo", "line"],
  ...["edit.cut", "edit.copy", "edit.paste", "edit.paste_plain", "edit.select_all", "line"],
  ...["record.rename", "record.move", "entry.copy_markdown", "line", "record.delete"],
];
const VIEW: Item[] = [
  ...VIEWS.map((view) => `view.toggle.${view}`),
  ...["line", "area.left", "area.bottom", "area.right", "line"],
  {
    id: "layout",
    label: "layout.menu",
    items: [
      ...["layout.split_right", "layout.split_down", "layout.join", "line"],
      ...["layout.tab_next_group", "layout.tab_prev_group", "line"],
      ...["layout.maximize", "layout.grow", "layout.shrink"],
    ],
  },
  ...["layout.undo", "layout.reset", "line"],
  { id: "theme", label: "menu.theme", items: THEMES.map((theme) => `theme.${theme}`) },
  {
    id: "zoom",
    label: "menu.zoom",
    items: [
      ...["zoom.in", "zoom.out", "zoom.reset", "line", ...ZOOMS.map((zoom) => `zoom.${zoom}`)],
      ...["line", "terminal.larger", "terminal.smaller"],
    ],
  },
  ...["line", "sections.collapse", "sections.expand", "editor.source"],
];
const GO: Item[] = [
  ...[
    "palette",
    "go.topic",
    "go.project",
    "go.kb_entry",
    "go.contact",
    "vault.entry_go",
    "go.file",
    "kb.go_heading",
    "line",
  ],
  ...["go.week", "go.inbox", "go.knowledge", "go.questions", "go.contacts", "go.vault", "go.imports", "go.trash"],
  "line",
  ...["back", "forward", "line", "tab.next", "tab.previous", "line"],
  ...["focus.projects", "focus.page", "focus.terminal", "focus.chat", "area.next", "area.previous"],
];
const TOOLS: Item[] = [
  ...["claude.start", "claude.start_with", "codex.review", "claude.restart", "claude.free_new", "claude.fill", "line"],
  ...["chat.new", "chat.browser", "chat.sign_out", "line"],
  ...["browser.new", "browser.devtools", "browser.clear", "line"],
  ...["dictate", "line", "folder.vscode", "line"],
  ...["vault.lock", "vault.unlock", "vault.create", "vault.import"],
  ...["vault.request_show", "vault.request_allow", "vault.request_allow_session", "vault.request_deny"],
  ...["line", "claude.setup", "voice.settings"],
];

const STATUS: Item = {
  id: "status",
  label: "menu.set_status",
  items: STATUSES.map((status) => `record.status.${status}`),
  keysOf: "record.status",
};
const PRIORITY: Item = {
  id: "priority",
  label: "menu.set_priority",
  items: [...PRIORITIES, "none"].map((priority) => `record.priority.${priority}`),
  keysOf: "record.priority",
};
const DUE = ["record.due", "record.due_clear"];
const REPORT = ["record.report", "record.report_clear", "record.reported"];
const OVERVIEW: Item = {
  id: "overview",
  label: "overview.title",
  items: [
    ...["overview.blocked", "overview.idle", "overview.done", "overview.decided", "overview.created"],
    ...["overview.to_check", "overview.questions_late"],
  ],
};
const FOLDERS: Item = {
  id: "folders",
  label: "folders.title",
  items: [
    ...["folder.switch", "folder.set", "folder.add", "folder.show_all", "line"],
    ...[
      "folder.commit_mode",
      "folder.settings",
      "line",
      "folder.pull",
      "folder.fetch",
      "folder.branch",
      "folder.new_branch",
    ],
  ],
};
/** Of a file, as it is or as it changed. */
const FILE_ITEMS: Item[] = [
  ...["repo.open_default", "repo.show", "line", "repo.mention", "repo.reveal", "repo.show_changes", "repo.history"],
  ...["line", "repo.copy_path", "repo.copy_relative"],
];
/** By the kind of page. The others have nothing of their own. */
const PAGE: Partial<Record<string, Item[]>> = {
  topic: [STATUS, PRIORITY, ...DUE, ...REPORT, "line", FOLDERS, "line", "message.write", "record.copy_id"],
  epic: [...DUE, ...REPORT, "line", OVERVIEW, "line", FOLDERS, "line", "message.write", "record.copy_id"],
  project: [...DUE, "project.link_add", "line", OVERVIEW, "line", FOLDERS, "line", "message.write", "record.copy_id"],
  kb: [
    ...["kb.edit", "kb.history", "kb.restore", "kb.save_file", "line"],
    ...[
      "kb.verify",
      "kb.retire",
      "kb.make_live",
      "kb.merge",
      "kb.to_memory",
      "kb.to_document",
      "kb.keep_both",
      "kb.replace",
    ],
  ],
  knowledge: ["kb.review", "overview.to_check", "kb.inactive", "kb.find_duplicates"],
  inbox: ["inbox.open", "inbox.filed"],
  questions: ["overview.questions_late"],
  contact: ["contact.job_title", "contact.company", "contact.email", "contact.address", "contact.merge"],
  transcript: [
    ...["transcript.find", "line", "transcript.date", "transcript.person"],
    ...["line", "transcript.process", "transcript.copy_command", "transcript.not_processed"],
  ],
  imports: ["imports.undo"],
  trash: ["trash.restore", "trash.delete", "line", "trash.empty"],
  file: [
    ...["viewer.find", "viewer.go_to_line", "viewer.source", "viewer.rendered", "viewer.fit", "viewer.actual"],
    ...["line", ...FILE_ITEMS],
  ],
  diff: [
    ...["viewer.find", "line", "diff.next_change", "diff.prev_change", "diff.next_file", "diff.prev_file"],
    ...["line", "diff.open_current", ...FILE_ITEMS],
  ],
};

/** What the Edit menu names once, for a record as for a contact, a note, a question or a document. */
const FOR_ANY: Record<string, string> = {
  "record.rename": ".rename",
  "record.move": ".move",
  "record.delete": ".delete",
};
/** The command that does `id` to what is the closest: `handlers` go from the row with the focus out to the page. */
export function nearest(id: string, handlers: ReadonlyMap<string, unknown>): string {
  const ending = FOR_ANY[id];
  if (!ending) return id;
  const same = (one: string) => one === id || (one.endsWith(ending) && commandOf(one)?.home === "row");
  return [...handlers.keys()].find(same) ?? id;
}

export interface MenuContext {
  t: Translate;
  mac: boolean;
  /** What each command would do now; undefined when nothing answers it. */
  handlerOf(id: string): CommandHandler | undefined;
  /** The keys as shown; "" for none. */
  keys(id: string): string;
  /** The page in front, and what it is called. */
  page: Route["page"] | null;
  heading: { label: string; lead?: Extract<MenuEntry, object>["lead"] };
}

function itemsOf(menu: MenuId, { mac, page }: MenuContext): Item[] {
  switch (menu) {
    // The settings, the end of the app and what it is are in macOS's own menu.
    case "file":
      return mac ? FILE : [...FILE, "line", "settings", "line", "quit"];
    case "edit":
      return EDIT;
    case "view":
      return VIEW;
    case "go":
      return GO;
    case "page":
      return PAGE[page ?? ""] ?? [];
    case "tools":
      return TOOLS;
    case "help":
      return ["guide", "shortcuts", "release_notes", "update.restart", ...(mac ? [] : ["line", "about"])];
  }
}

/** Without a line at either end, nor two in a row. */
export const tidy = <T>(items: (T | "line")[]): (T | "line")[] =>
  items.filter(
    (item, i) => item !== "line" || (items.slice(0, i).some((one) => one !== "line") && nextIs(items, i) !== "line"),
  );
const nextIs = <T>(items: (T | "line")[], i: number) => items[i + 1] ?? "line";

function draw(items: Item[], context: MenuContext): MenuEntry[] {
  const { t, handlerOf, keys } = context;
  const entries = items.flatMap((item): MenuEntry[] => {
    if (item === "line") return [item];
    if (typeof item === "object") {
      const submenu = draw(item.items, context);
      const off = submenu.every((one) => one === "line" || one.disabled);
      return [
        {
          ...{ id: item.id, label: t(item.label), icon: iconOf(item.id), submenu, disabled: off },
          ...(item.keysOf && { keys: keys(item.keysOf) }),
        },
      ];
    }
    const other = INSTEAD[item];
    const id = other && handlerOf(other) ? other : item;
    const command = commandOf(id);
    const handler = handlerOf(id);
    if (!command || (!handler && ONLY_WHEN_THERE.has(id))) return [];
    return [
      {
        ...{ id, label: menuLabel(command, t, handler), keys: keys(id), icon: iconOf(id) },
        ...{ disabled: !handler || handler.disabled, danger: command.danger, checked: handler?.checked },
      },
    ];
  });
  return tidy(entries);
}

export interface BarMenu {
  id: MenuId;
  label: string;
  /** The Page menu of a page with nothing of its own. */
  disabled: boolean;
}

export const barMenus = (t: Translate, page: MenuContext["page"], mac = false): BarMenu[] =>
  MENUS.map((id) => ({
    id,
    label: t(mac && id === "view" ? "menu.view.m" : `menu.${id}`),
    disabled: id === "page" && PAGE[page ?? ""] === undefined,
  }));

export function menuItems(menu: MenuId, context: MenuContext): MenuEntry[] {
  const items = draw(itemsOf(menu, context), context);
  if (menu !== "page" || items.length === 0) return items;
  return [{ id: "heading", heading: true, ...context.heading }, "line", ...items];
}

/** The letter that opens each menu with Alt, as it is underlined in its title. */
const ACCESS = {
  en: { file: "f", edit: "e", view: "v", go: "g", page: "p", tools: "t", help: "h" },
  fr: { file: "f", edit: "é", view: "a", go: "l", page: "p", tools: "o", help: "i" },
} as const satisfies Record<string, Record<MenuId, string>>;
export const accessKey = (language: keyof typeof ACCESS, menu: MenuId): string => ACCESS[language][menu];

const bare = (letter: string) => letter.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
export const menuOfKey = (language: keyof typeof ACCESS, key: string): MenuId | undefined =>
  key.length === 1 ? MENUS.find((menu) => bare(accessKey(language, menu)) === bare(key)) : undefined;
