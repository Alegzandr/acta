/**
 * Every command of the app, once: its words, its keys and its home in the menu
 * bar (docs/design/menus.md 4.10.3). The palette, the menus, the tooltips, the
 * keys and the shortcuts page all read it, so they cannot drift. What a command
 * does, and whether it applies now, is said by what is on screen, through
 * `useCommands`: one that nothing answers is in no list.
 */
import { PRIORITIES, STATUSES } from "../../core/model.ts";
import type { Key, Translate } from "../../shared/i18n/index.ts";
import { VIEWS, type ViewId } from "../../shared/layout.ts";
import { PROXY_MODES } from "../../shared/network.ts";
import { LANGUAGES, TEXT_SIZES, THEMES, ZOOMS } from "../../shared/preferences.ts";
import { showKey } from "../repo/show-key.ts";
import { COPY_KEYS, type MainWord, REVEAL_KEYS } from "../vault/rows.ts";
import { canonical } from "./keys.ts";

export const MENUS = ["file", "edit", "view", "go", "page", "tools", "help"] as const;
export type MenuId = (typeof MENUS)[number];
/** "row": the menu of its row or view. "settings": set once, in Settings. Both are in the palette too. */
export type Home = MenuId | "row" | "settings";
type Args = Record<string, string | number>;
type Words = Key | ((t: Translate, args?: Args) => string);

export interface Command {
  id: string;
  home: Home;
  words: Words;
  /** In a menu, when it is shorter there: "Dark" under "Theme". */
  inMenu?: Words;
  /** Named by what it shows: "Files", checked, in a menu, "Files: Hide" in the palette. */
  toggle?: boolean;
  /** The first is the one shown. */
  keys: string[];
  macKeys?: string[];
  linuxKeys?: string[];
  /** Fields do this themselves: the keys are left to them. */
  fields?: boolean;
  /** The system or the field does it: the keys are shown, never listened to. */
  native?: boolean;
  danger?: boolean;
}

type More = Partial<Omit<Command, "id" | "home" | "words" | "keys">> & { keys?: string | string[] };
const list = (keys: string | string[] | undefined) => (keys === undefined ? [] : [keys].flat());
const command = (home: Home, id: string, words: Words, { keys, ...more }: More = {}): Command => ({
  ...{ id, home, words, keys: list(keys) },
  ...more,
});

/** What the vault's entry has to copy or show: its password when nothing says otherwise. */
const wordOf = (args?: Args) => (args?.word ?? "login") as MainWord;

export const VIEW_NAMES: Record<ViewId, Key> = {
  projects: "view.projects",
  inbox: "tree.inbox",
  knowledge: "tree.knowledge",
  terminal: "terminal.title",
  chat: "chat.title",
  agent_browser: "view.agent_browser",
  free_claude: "tool.free",
  sessions: "view.sessions",
  files: "view.files",
  commits: "view.commits",
};
const VIEW_KEYS: Partial<Record<ViewId, More>> = {
  terminal: { keys: ["Ctrl+`", "Mod+Shift+J"] },
  chat: { keys: "Mod+Shift+H" },
  free_claude: { keys: "Mod+Alt+J" },
  files: { keys: "Mod+Shift+E" },
  commits: { keys: "Mod+Shift+G" },
};
const LANGUAGE_NAMES = { en: "English", fr: "Français" };
const of = (key: Key, value: (t: Translate) => string, name: string) => (t: Translate) => t(key, { [name]: value(t) });
export const percent = (t: Translate, value: number) => t("percent", { n: value });

export const COMMANDS: readonly Command[] = [
  command("file", "topic.new", "cmd.new_topic", { keys: "Mod+T" }),
  command("file", "epic.new", "cmd.new_epic"),
  command("file", "project.new", "cmd.new_project"),
  command("file", "contact.new", "cmd.contact_new"),
  command("file", "vault.new", "cmd.vault_new"),
  command("file", "kb.from_file", "cmd.kb_from_file"),
  command("file", "capture", "cmd.capture", { keys: "Mod+N" }),
  command("file", "transcript.add", "cmd.transcript_add"),
  command("file", "file.attach", "cmd.attach", { keys: "Mod+Shift+A" }),
  command("file", "data.export", "cmd.export"),
  command("file", "data.handover", "cmd.handover"),
  command("file", "data.client", "cmd.client"),
  command("file", "data.import", "cmd.import"),
  command("file", "data.snapshot", "cmd.snapshot"),
  command("file", "tab.close", "tab.close", { keys: "Mod+W" }),
  command("file", "tab.close_others", "tab.close_others"),
  command("file", "tab.reopen", "tab.reopen", { keys: "Mod+Shift+T" }),
  command("file", "settings", "cmd.settings", { keys: "Mod+," }),
  // Alt+F4 closes the window on Windows, and macOS quits from its own menu.
  command("file", "quit", "cmd.quit", { linuxKeys: ["Mod+Q"] }),

  command("edit", "undo", "cmd.undo", { keys: "Mod+Z", fields: true }),
  command("edit", "redo", "cmd.redo", { keys: ["Mod+Shift+Z", "Mod+Y"], macKeys: ["Mod+Shift+Z"], fields: true }),
  command("edit", "edit.cut", "md.cut", { keys: "Mod+X", native: true }),
  command("edit", "edit.copy", "md.copy", { keys: "Mod+C", native: true }),
  command("edit", "edit.paste", "md.paste", { keys: "Mod+V", native: true }),
  command("edit", "edit.paste_plain", "cmd.md_paste_plain", { keys: "Mod+Shift+V", native: true }),
  command("edit", "edit.select_all", "cmd.select_all", { keys: "Mod+A", native: true }),
  command("edit", "record.rename", "tree.rename", { keys: ["F2", "E"] }),
  command("edit", "record.move", "cmd.move_to", { keys: "M" }),
  command("edit", "entry.copy_markdown", "cmd.entry_copy", { inMenu: "entry.copy_markdown" }),
  command("edit", "record.reorder_up", "folders.move_up", { keys: "Alt+ArrowUp" }),
  command("edit", "record.reorder_down", "folders.move_down", { keys: "Alt+ArrowDown" }),
  command("edit", "record.delete", "common.delete", {
    keys: "Delete",
    macKeys: ["Delete", "Mod+Backspace"],
    danger: true,
    // Cmd+Backspace in a field erases to the start of the line.
    fields: true,
  }),

  ...VIEWS.map((view) =>
    command("view", `view.toggle.${view}`, VIEW_NAMES[view], { toggle: true, ...VIEW_KEYS[view] }),
  ),
  command("view", "area.left", "area.left", { toggle: true, keys: "Mod+B" }),
  command("view", "area.bottom", "area.bottom", { toggle: true, keys: "Mod+J" }),
  command("view", "area.right", "area.right", { toggle: true, keys: "Mod+Shift+B" }),
  command("view", "layout.split_right", "cmd.split_right", { keys: "Mod+\\" }),
  command("view", "layout.split_down", "cmd.split_down"),
  command("view", "layout.join", "cmd.join_groups"),
  command("view", "layout.tab_next_group", "cmd.tab_next_group"),
  command("view", "layout.tab_prev_group", "cmd.tab_prev_group"),
  command("view", "layout.maximize", "cmd.zoom", { keys: "Mod+Shift+Enter" }),
  command("view", "layout.grow", "cmd.grow_area"),
  command("view", "layout.shrink", "cmd.shrink_area"),
  command("view", "layout.undo", "cmd.layout_undo"),
  command("view", "layout.reset", "cmd.layout_reset"),
  ...THEMES.map((theme) =>
    command(
      "view",
      `theme.${theme}`,
      of("cmd.theme", (t) => t(`settings.theme.${theme}`), "value"),
      {
        inMenu: `settings.theme.${theme}`,
      },
    ),
  ),
  command("view", "zoom.in", "cmd.zoom_in", { keys: "Mod+=" }),
  command("view", "zoom.out", "cmd.zoom_out", { keys: "Mod+-" }),
  command("view", "zoom.reset", "cmd.zoom_reset", { keys: "Mod+0" }),
  ...ZOOMS.map((zoom) =>
    command(
      "view",
      `zoom.${zoom}`,
      of("cmd.zoom_to", (t) => percent(t, zoom), "value"),
      {
        inMenu: (t) => percent(t, zoom),
      },
    ),
  ),
  command("view", "terminal.larger", "cmd.terminal_larger", { keys: "Mod+Alt+=", macKeys: ["Mod+Shift+="] }),
  command("view", "terminal.smaller", "cmd.terminal_smaller", { keys: "Mod+Alt+-", macKeys: ["Mod+Shift+-"] }),
  command("view", "sections.collapse", "cmd.sections_collapse", { keys: "Mod+Shift+[" }),
  command("view", "sections.expand", "cmd.sections_expand", { keys: "Mod+Shift+]" }),
  command("view", "editor.source", "cmd.md_source_show", { keys: "Mod+Shift+M" }),
  // The keys of these are the editor's own (editor/view.ts).
  command("row", "editor.bold", "cmd.md_bold", { keys: "Mod+B", native: true }),
  command("row", "editor.italic", "cmd.md_italic", { keys: "Mod+I", native: true }),
  command("row", "editor.code", "cmd.md_code", { keys: "Mod+E", native: true }),
  command("row", "editor.strike", "cmd.md_strike"),
  command("row", "editor.link", "cmd.md_link", { keys: "Mod+K", native: true }),
  command("row", "editor.text", "slash.text"),
  command("row", "editor.h1", "slash.h1", { keys: "Mod+Shift+1", native: true }),
  command("row", "editor.h2", "slash.h2", { keys: "Mod+Shift+2", native: true }),
  command("row", "editor.h3", "slash.h3", { keys: "Mod+Shift+3", native: true }),
  command("row", "editor.bullets", "slash.bullets", { keys: "Mod+Shift+8", native: true }),
  command("row", "editor.numbers", "slash.numbers", { keys: "Mod+Shift+7", native: true }),
  command("row", "editor.tasks", "slash.tasks", { keys: "Mod+Shift+9", native: true }),
  command("row", "editor.quote", "slash.quote"),
  command("row", "editor.pastePlain", "cmd.md_paste_plain", { keys: "Mod+Shift+V", native: true }),

  command("go", "palette", "cmd.search", { keys: ["Mod+K", "Mod+Shift+K"] }),
  command("go", "go.topic", "cmd.go_topic", { keys: "Mod+P" }),
  command("go", "go.project", "cmd.switch_project", { keys: "Mod+O" }),
  command("go", "go.kb_entry", "cmd.kb_open", { keys: "Mod+D" }),
  command("go", "go.contact", "cmd.contact_go"),
  command("go", "go.file", "cmd.go_to_file"),
  command("go", "kb.go_heading", "cmd.go_heading", { keys: "Mod+Shift+O" }),
  command("go", "go.week", "cmd.week_go"),
  command("go", "go.inbox", "cmd.go_inbox", { keys: "Mod+I" }),
  command("go", "go.knowledge", "cmd.kb_go", { keys: "Mod+L" }),
  command("go", "go.questions", "cmd.questions_open"),
  command("go", "go.contacts", "cmd.contacts_open"),
  command("go", "go.vault", "cmd.vault_go"),
  command("go", "go.imports", "cmd.imports_go"),
  command("go", "vault.entry_go", "cmd.vault_entry_go"),
  command("go", "go.trash", "cmd.go_trash"),
  command("go", "back", "cmd.back", { keys: "Alt+ArrowLeft", macKeys: ["Mod+["] }),
  command("go", "forward", "cmd.forward", { keys: "Alt+ArrowRight", macKeys: ["Mod+]"] }),
  command("go", "tab.next", "shortcuts.next_tab", { keys: "Ctrl+Tab" }),
  command("go", "tab.previous", "shortcuts.previous_tab", { keys: "Ctrl+Shift+Tab" }),
  command("go", "focus.projects", "shortcuts.focus_projects", { keys: "Mod+1" }),
  command("go", "focus.page", "shortcuts.focus_page", { keys: "Mod+2" }),
  command("go", "focus.terminal", "shortcuts.focus_terminal", { keys: "Mod+3" }),
  command("go", "focus.chat", "shortcuts.focus_chat", { keys: "Mod+4" }),
  command("go", "area.next", "cmd.next_area", { keys: "F6" }),
  command("go", "area.previous", "cmd.prev_area", { keys: "Shift+F6" }),

  command("page", "record.status", "menu.set_status", { keys: "S" }),
  ...STATUSES.map((status) =>
    command(
      "page",
      `record.status.${status}`,
      of("cmd.set_status", (t) => t(`status.${status}`), "status"),
      {
        inMenu: `status.${status}`,
      },
    ),
  ),
  command("page", "record.priority", "menu.set_priority", { keys: "P" }),
  ...([...PRIORITIES, "none"] as const).map((priority) =>
    command(
      "page",
      `record.priority.${priority}`,
      of("cmd.set_priority", (t) => t(`priority.${priority}`), "priority"),
      { inMenu: `priority.${priority}` },
    ),
  ),
  command("page", "record.due", "cmd.due_set", { keys: "D" }),
  command("page", "record.due_clear", "cmd.due_clear"),
  command("page", "record.report", "cmd.report_set", { keys: "R" }),
  command("page", "record.report_clear", "cmd.report_clear"),
  command("page", "record.reported", (t, args) => t(args?.done ? "cmd.unreported" : "cmd.reported")),
  command("page", "message.write", "cmd.message_write", { inMenu: "message.write" }),
  command("page", "record.copy_id", "meta.copy_id"),
  command("page", "project.link_add", "cmd.link_add"),
  command("page", "overview.blocked", "cmd.show_blocked"),
  command("page", "overview.idle", "cmd.show_idle"),
  command("page", "overview.done", "cmd.show_done_week"),
  command("page", "overview.decided", "cmd.show_decided_week"),
  command("page", "overview.created", "cmd.show_created_week"),
  command("page", "overview.to_check", "cmd.show_to_check"),
  command("page", "overview.questions_late", "cmd.show_questions_late"),
  command("page", "folder.switch", "cmd.folder_switch"),
  command("page", "folder.set", "folders.set"),
  command("page", "folder.add", "cmd.folders_add"),
  command("page", "folder.show_all", "cmd.folders_show"),
  command("page", "folder.commit_mode", "cmd.commit_mode"),
  command("page", "folder.settings", "cmd.folder_settings"),
  command("page", "folder.pull", "cmd.folder_pull"),
  command("page", "folder.fetch", "cmd.folder_fetch"),
  command("page", "folder.branch", "cmd.folder_branch"),
  command("page", "folder.new_branch", "cmd.new_branch"),
  command("page", "inbox.open", "cmd.inbox_open"),
  command("page", "inbox.filed", "cmd.inbox_filed"),
  command("page", "kb.edit", "cmd.kb_edit", { inMenu: "common.edit", keys: "E" }),
  command("page", "kb.history", "cmd.kb_history", { inMenu: "kb.show_history", keys: "H" }),
  command("page", "kb.restore", "history.restore"),
  command("page", "kb.save_file", "cmd.save_file"),
  command("page", "kb.verify", "cmd.kb_verify", { keys: "V" }),
  command("page", "kb.retire", "cmd.kb_retire"),
  command("page", "kb.make_live", "cmd.kb_make_live"),
  command("page", "kb.merge", "cmd.kb_merge"),
  command("page", "kb.to_memory", "cmd.kb_to_memory"),
  command("page", "kb.to_document", "cmd.kb_to_document"),
  command("page", "kb.keep_both", (t, args) => t("cmd.kb_keep_both", args)),
  command("page", "kb.replace", (t, args) => t("cmd.kb_replace", args)),
  command("page", "kb.review", "cmd.kb_review"),
  command("page", "kb.inactive", "cmd.show_inactive"),
  command("page", "kb.find_duplicates", "cmd.kb_find_duplicates"),
  command("page", "contact.job_title", "cmd.contact_job_title"),
  command("page", "contact.company", "cmd.contact_company"),
  command("page", "contact.email", "cmd.contact_email"),
  command("page", "contact.address", "cmd.contact_address"),
  command("page", "contact.merge", "cmd.contact_merge", { inMenu: "contact.merge" }),
  command("page", "transcript.find", "cmd.transcript_find", { keys: "Mod+F" }),
  command("page", "transcript.date", "cmd.transcript_date", { keys: "D" }),
  command("page", "transcript.person", "cmd.transcript_person", { keys: "P" }),
  command("page", "transcript.process", "transcript.process"),
  command("page", "transcript.copy_command", "ready.copy_command", { keys: "C" }),
  command("page", "transcript.not_processed", "transcript.mark_not_processed"),
  command("page", "imports.undo", "cmd.import_undo"),
  command("page", "trash.restore", "cmd.trash_restore", { keys: "R" }),
  command("page", "trash.delete", "cmd.trash_delete", { keys: "Delete", danger: true }),
  command("page", "trash.empty", "cmd.trash_empty", { danger: true }),
  command("page", "trash.select_all", "cmd.select_all", { keys: "Mod+A", fields: true }),

  command("tools", "claude.start", "tool.claude_start", { keys: "Ctrl+Shift+`" }),
  command("tools", "claude.start_with", "tool.choose_agent"),
  command("tools", "codex.review", "tool.review_changes"),
  command("tools", "claude.restart", "cmd.claude_restart"),
  command("tools", "claude.free_new", "tool.free_new"),
  command("tools", "claude.setup", "cmd.setup"),
  command("tools", "claude.fill", "cmd.fill"),
  command("tools", "chat.new", "tool.chat_new"),
  command("tools", "chat.browser", "chat.browser"),
  command("tools", "chat.sign_out", "chat.signout"),
  command("tools", "browser.new", "tool.browser_new"),
  command("tools", "browser.devtools", "cmd.browser_devtools", { keys: "F12" }),
  command("tools", "browser.clear", "cmd.clear_browser"),
  command("tools", "dictate", "cmd.dictate", { keys: "Mod+Shift+Space" }),
  command("tools", "dictate.stop", "cmd.dictate_stop"),
  command("tools", "folder.vscode", "folders.open_vscode"),
  command("tools", "vault.lock", "cmd.vault_lock"),
  command("tools", "vault.unlock", "cmd.vault_unlock"),
  command("tools", "vault.create", "cmd.vault_create"),
  command("tools", "vault.import", "cmd.vault_import"),
  command("tools", "vault.request_show", "cmd.vault_request_show"),
  command("tools", "vault.request_allow", "cmd.vault_request_allow"),
  command("tools", "vault.request_allow_session", "cmd.vault_request_allow_session"),
  command("tools", "vault.request_deny", "cmd.vault_request_deny"),

  // On macOS, the system looks in the Help menu with Cmd+?.
  command("help", "guide", "cmd.guide", { keys: "F1", macKeys: [] }),
  command("help", "shortcuts", "cmd.shortcuts", { keys: "Mod+/" }),
  command("help", "release_notes", "settings.release_notes"),
  command("help", "update.restart", "cmd.restart_update"),
  command("help", "about", "cmd.about"),

  command("row", "tree.collapse_all", "cmd.tree_collapse_all"),
  command("row", "record.open_new_tab", "tab.open_new", { keys: "Mod+Enter" }),
  ...VIEWS.flatMap((view) => {
    const name = (t: Translate) => t(VIEW_NAMES[view]);
    return [
      command("row", `view.left.${view}`, of("cmd.view_left", name, "view")),
      command("row", `view.right.${view}`, of("cmd.view_right", name, "view")),
      command("row", `view.bottom.${view}`, of("cmd.view_bottom", name, "view")),
      command("row", `view.page.${view}`, of("cmd.view_page", name, "view")),
      command("row", `view.split.${view}`, of("cmd.view_split_off", name, "view")),
    ];
  }),
  command("row", "note.make_topic", "inbox.make_topic", { keys: "T" }),
  command("row", "note.file", "inbox.file_to", { keys: "F" }),
  command("row", "note.unfile", "cmd.unfile"),
  command("row", "question.answer", "cmd.question_answer", { inMenu: "question.mark_answered", keys: "A" }),
  command("row", "question.edit", "cmd.question_edit", { inMenu: "common.edit", keys: "E" }),
  command("row", "question.date", "cmd.question_date", { keys: "D" }),
  command("row", "question.date_clear", "cmd.question_date_clear"),
  command("row", "question.message", "cmd.question_message", { inMenu: "message.write" }),
  command("row", "question.drop", "cmd.question_drop"),
  command("row", "question.reopen", "cmd.question_reopen", { inMenu: "question.reopen" }),
  command("row", "question.move", "cmd.question_move", { inMenu: "question.move", keys: "M" }),
  command("row", "question.delete", "cmd.question_delete", { inMenu: "common.delete", keys: "Delete", danger: true }),
  command("row", "note.edit", "cmd.note_edit", { inMenu: "common.edit", keys: "E" }),
  command("row", "note.delete", "cmd.note_delete", { inMenu: "common.delete", keys: "Delete", danger: true }),
  command("row", "entry.edit", "cmd.entry_edit", { inMenu: "common.edit", keys: "E" }),
  command("row", "entry.delete", "cmd.entry_delete", { inMenu: "common.delete", keys: "Delete", danger: true }),
  command("row", "contact.rename", "cmd.contact_rename", { inMenu: "contact.rename", keys: "F2" }),
  command("row", "contact.move", "cmd.contact_move", { inMenu: "contact.move", keys: "M" }),
  command("row", "contact.delete", "cmd.contact_delete", { keys: "Delete", danger: true }),
  command("row", "vault.copy", (t, args) => t(COPY_KEYS[wordOf(args)]), { keys: "Mod+C", native: true }),
  command("row", "vault.copy_username", "vault.copy_username", { keys: "Mod+Shift+C" }),
  command("row", "vault.copy_totp", "vault.copy_totp"),
  command("row", "vault.reveal", (t, args) => t(REVEAL_KEYS[wordOf(args)])),
  command("row", "vault.generate", "cmd.vault_generate"),
  command("row", "vault.env_paste", "cmd.vault_env_paste"),
  command("row", "vault.env_import", "cmd.vault_env_import"),
  command("row", "vault.file_choose", "cmd.vault_file_choose"),
  command("row", "vault.rename", "cmd.vault_rename", { keys: ["F2", "E"] }),
  command("row", "vault.move", "cmd.vault_move", { keys: "M" }),
  command("row", "vault.change_kind", "cmd.vault_change_kind"),
  command("row", "vault.access_on", "cmd.vault_access_on"),
  command("row", "vault.access_off", "cmd.vault_access_off"),
  command("row", "vault.delete", "cmd.vault_delete", { keys: "Delete", danger: true }),
  command("row", "kb.move", "cmd.kb_move", { inMenu: "kb.move_to", keys: "M" }),
  command("row", "kb.delete", "cmd.kb_delete", { inMenu: "common.delete", keys: "Delete", danger: true }),
  command("row", "transcript.rename", "cmd.transcript_rename", { keys: "F2" }),
  command("row", "transcript.delete", "transcript.delete", { keys: "Delete", danger: true }),
  command("row", "file.save_as", "cmd.attachment_save"),
  command("row", "file.open", "cmd.attachment_open"),
  command("row", "file.versions", "cmd.attachment_versions"),
  command("row", "files.refresh", "cmd.files_refresh"),
  command("row", "files.collapse", "cmd.files_collapse"),
  command("row", "files.changed_only", (t, args) => t(args?.shown ? "cmd.files_all" : "files.changed_only")),
  command("row", "repo.files_folder", "cmd.files_folder"),
  command("row", "repo.commits_folder", "cmd.commits_folder"),
  command("row", "repo.open_default", "files.open_default"),
  command("row", "repo.show", (t, args) => t(showKey(String(args?.platform)))),
  command("row", "repo.mention", "files.mention", { keys: "Shift+Enter" }),
  command("row", "repo.show_changes", "files.show_changes"),
  command("row", "repo.history", "files.history"),
  command("row", "repo.reveal", "files.reveal"),
  command("row", "repo.copy_path", "folders.copy_path"),
  command("row", "repo.copy_relative", "files.copy_relative"),
  command("row", "viewer.find", "cmd.viewer_find", { keys: "Mod+F" }),
  command("row", "viewer.go_to_line", "cmd.viewer_go_to_line", { keys: "Mod+G" }),
  command("row", "viewer.source", "cmd.viewer_source"),
  command("row", "viewer.rendered", "cmd.viewer_rendered"),
  command("row", "viewer.fit", "cmd.viewer_fit"),
  command("row", "viewer.actual", "cmd.viewer_actual"),
  command("row", "diff.next_change", "diff.next_change", { keys: "F7" }),
  command("row", "diff.prev_change", "diff.prev_change", { keys: "Shift+F7" }),
  command("row", "diff.next_file", "cmd.diff_next_file", { keys: "Alt+ArrowDown" }),
  command("row", "diff.prev_file", "cmd.diff_prev_file", { keys: "Alt+ArrowUp" }),
  command("row", "diff.open_current", "diff.open_current"),
  command("row", "commits.branch", "cmd.commits_branch"),
  command("row", "commits.all", "cmd.commits_all"),
  command("row", "commits.head", "cmd.commits_head"),
  command("row", "commits.copy_hash", "cmd.commits_copy_hash"),
  command("row", "commits.clear_path", "commits.clear_path"),
  command("row", "files.ignored", (t, args) => t(args?.shown ? "cmd.files_ignored_hide" : "files.show_ignored")),

  ...LANGUAGES.map((language) =>
    command(
      "settings",
      `language.${language}`,
      of("cmd.language", () => LANGUAGE_NAMES[language], "value"),
    ),
  ),
  ...TEXT_SIZES.map((size) =>
    command(
      "settings",
      `text_size.${size}`,
      of("cmd.text_size", (t) => t(`settings.text_size.${size}`), "value"),
    ),
  ),
  command("settings", "profile.name", "cmd.profile_name"),
  command("settings", "profile.job_title", "cmd.profile_job_title"),
  command("settings", "claude_update.on", "cmd.claude_update_on"),
  command("settings", "claude_update.off", "cmd.claude_update_off"),
  command("settings", "resume.on", "cmd.resume_on"),
  command("settings", "resume.off", "cmd.resume_off"),
  command("settings", "flash.on", "cmd.flash_on"),
  command("settings", "flash.off", "cmd.flash_off"),
  command("settings", "usage.on", "cmd.usage_on"),
  command("settings", "usage.off", "cmd.usage_off"),
  command("settings", "vault.recovery", "cmd.vault_unlock_recovery"),
  command("settings", "vault.replace_recovery", "cmd.vault_replace_recovery"),
  command("settings", "vault.make_recovery", "cmd.vault_make_recovery"),
  command("settings", "vault.change_master", "cmd.vault_change_master"),
  command("settings", "vault.settings", "cmd.vault_settings"),
  command("settings", "voice.settings", "cmd.voice_settings"),
  ...PROXY_MODES.map((mode) =>
    command(
      "settings",
      `proxy.${mode}`,
      of("cmd.proxy", (t) => t(`settings.proxy.${mode}`), "value"),
    ),
  ),
  command("settings", "network.test", "cmd.network_test"),
];

const BY_ID = new Map(COMMANDS.map((one) => [one.id, one]));
export const commandOf = (id: string): Command | undefined => BY_ID.get(id);

/** Without `linux`, what only Linux has is left out. */
export const keysOf = ({ keys, macKeys, linuxKeys }: Command, mac: boolean, linux = false) =>
  (mac ? macKeys : linux ? linuxKeys : undefined) ?? keys;

/** Commands by chord, as `chordsOf` writes them. */
export function keymap(mac: boolean, linux = false): Map<string, Command[]> {
  const map = new Map<string, Command[]>();
  for (const one of COMMANDS.filter(({ native }) => !native)) {
    for (const chord of keysOf(one, mac, linux).map((keys) => canonical(keys, mac))) {
      map.set(chord, [...(map.get(chord) ?? []), one]);
    }
  }
  return map;
}

const say = (words: Words, t: Translate, args?: Args) =>
  typeof words === "function" ? words(t, args) : t(words, args);

export interface Shown {
  checked?: boolean;
  args?: Args;
}
export const menuLabel = ({ words, inMenu }: Command, t: Translate, { args }: Shown = {}) =>
  say(inMenu ?? words, t, args);
export function paletteLabel({ words, toggle }: Command, t: Translate, { checked, args }: Shown = {}): string {
  const label = say(words, t, args);
  return toggle ? t(checked ? "cmd.view_hide" : "cmd.view_show", { view: label }) : label;
}
