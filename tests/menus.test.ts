import { expect, test } from "vitest";
import { parseMenus } from "../src/main/menus.ts";
import { commandOf, MENUS } from "../src/renderer/commands/registry.ts";
import type { CommandHandler } from "../src/renderer/commands/use-commands.ts";
import type { MenuEntry } from "../src/renderer/design/index.ts";
import {
  accessKey,
  barMenus,
  type MenuContext,
  menuItems,
  menuOfKey,
  nearest,
  tidy,
} from "../src/renderer/menus/model.ts";
import { nativeItems } from "../src/renderer/menus/native.ts";
import { NOT_THE_PAGE } from "../src/renderer/tree/model.ts";
import { translator } from "../src/shared/i18n/index.ts";

const PAGES = [
  "inbox",
  "topic",
  "epic",
  "project",
  "kb",
  "knowledge",
  "questions",
  "contact",
  "transcript",
  "trash",
] as const;
const context = (more: Partial<MenuContext> = {}, handlers: Record<string, CommandHandler> = {}): MenuContext => ({
  ...{ t: translator("en"), mac: false, handlerOf: (id) => handlers[id], keys: () => "" },
  ...{ page: "topic", heading: { label: "Topic Alexandre" }, ...more },
});
type Item = Exclude<MenuEntry, "line">;
const flat = (entries: MenuEntry[]): Item[] =>
  entries.flatMap((entry) => (entry === "line" ? [] : [entry, ...flat(entry.submenu ?? [])]));
const run = () => {};

test("every item is a command of the registry whose home is that menu", () => {
  for (const page of PAGES) {
    for (const menu of MENUS) {
      const groups = new Set(["layout", "theme", "zoom", "status", "priority", "overview", "folders", "heading"]);
      const items = flat(menuItems(menu, context({ page: page as MenuContext["page"] })));
      for (const { id } of items.filter((item) => !groups.has(item.id))) {
        expect(commandOf(id)?.home, `${menu}: ${id}`).toBe(menu);
      }
    }
  }
});

test("Rename, Move and Delete of the Edit menu are for what is the closest", () => {
  const at = (...ids: string[]) => new Map(ids.map((id) => [id, {}]));
  // A question of a topic's page, then the page.
  const onRow = at(
    "question.edit",
    "question.move",
    "question.delete",
    "record.rename",
    "record.move",
    "record.delete",
  );
  expect(nearest("record.delete", onRow)).toBe("question.delete");
  expect(nearest("record.move", onRow)).toBe("question.move");
  expect(nearest("record.rename", onRow)).toBe("record.rename");
  expect(nearest("record.delete", at("record.delete", "question.delete"))).toBe("record.delete");
  expect(nearest("record.rename", at("contact.rename"))).toBe("contact.rename");
  // A vault entry, and a file: that one is not the page's to delete.
  expect(nearest("record.delete", at("vault.copy", "vault.delete"))).toBe("vault.delete");
  expect(nearest("record.delete", at(...Object.keys(NOT_THE_PAGE), "vault.delete"))).toBe("record.delete");
  // The trash has its own commands, in the Page menu.
  expect(nearest("record.delete", at("trash.delete"))).toBe("record.delete");
  expect(nearest("record.due", at("transcript.due"))).toBe("record.due");
});

test("what waits for a state is in the menu only then", () => {
  const ids = (menu: "page" | "help", handlers = {}) =>
    flat(menuItems(menu, context({ page: "kb" }, handlers))).map(({ id }) => id);
  expect(ids("page")).not.toContain("kb.restore");
  expect(ids("page", { "kb.restore": { run } })).toContain("kb.restore");
  expect(ids("help")).not.toContain("update.restart");
  expect(ids("help", { "update.restart": { run } })).toContain("update.restart");
});

test("what does not apply is disabled, what does not exist here is absent", () => {
  const file = flat(menuItems("file", context({}, { "tab.close": { run, disabled: true }, capture: { run } })));
  const find = (id: string) => file.find((item) => item.id === id);
  expect(find("tab.close")?.disabled).toBe(true);
  expect(find("topic.new")?.disabled).toBe(true);
  expect(find("capture")?.disabled).toBeFalsy();
  expect(find("vault.new")).toBeUndefined();
  const zoom = flat(menuItems("view", context({}, { "zoom.100": { run, checked: true } })));
  expect(zoom.find(({ id }) => id === "zoom.100")?.checked).toBe(true);
  expect(zoom.some(({ id }) => id === "zoom.200")).toBe(false);
});

test("the Page menu names what it acts on, and is off where a page has nothing", () => {
  const [heading] = menuItems("page", context());
  expect(heading).toMatchObject({ heading: true, label: "Topic Alexandre" });
  expect(menuItems("page", context({ page: "settings" }))).toEqual([]);
  const off = (page: MenuContext["page"]) => barMenus(translator("en"), page).find(({ id }) => id === "page")?.disabled;
  expect([off("topic"), off("settings"), off(null)]).toEqual([false, true, true]);
});

test("one line for two commands that follow the state", () => {
  const ids = (handlers: Record<string, CommandHandler>) =>
    flat(menuItems("tools", context({}, handlers))).map(({ id }) => id);
  expect(ids({ dictate: { run } })).toContain("dictate");
  expect(ids({ "dictate.stop": { run } })).toContain("dictate.stop");
  expect(ids({ "dictate.stop": { run } })).not.toContain("dictate");
});

test("no line leads, ends or doubles", () => {
  expect(tidy(["line", "a", "line", "line", "b", "line"])).toEqual(["a", "line", "b"]);
  expect(tidy(["line", "line"])).toEqual([]);
});

test("the letters open their menu in both languages, and are in its title", () => {
  for (const language of ["en", "fr"] as const) {
    for (const { id, label } of barMenus(translator(language), null)) {
      expect(label.toLowerCase()).toContain(accessKey(language, id));
      expect(menuOfKey(language, accessKey(language, id))).toBe(id);
    }
  }
  // "É" is typed as "e".
  expect(menuOfKey("fr", "e")).toBe("edit");
  expect(menuOfKey("en", "F4")).toBeUndefined();
});

test("macOS gets the same menus, without the keys a field would type", () => {
  const all = MENUS.flatMap((menu) => nativeItems(menuItems(menu, context({ mac: true }))));
  const items = (list: typeof all): Exclude<(typeof all)[number], "line">[] =>
    list.flatMap((item) => (item === "line" ? [] : [item, ...items(item.items ?? [])]));
  const byId = new Map(items(all).map((item) => [item.id, item]));
  expect(byId.get("palette")?.accelerator).toBe("CommandOrControl+K");
  expect(byId.get("tab.next")?.accelerator).toBe("Control+Tab");
  for (const id of ["record.delete", "record.rename", "record.due"]) {
    expect(byId.get(id)?.accelerator, id).toBeUndefined();
  }
  expect(byId.get("edit.copy")).toMatchObject({ role: "copy", enabled: true });
  expect(byId.has("quit")).toBe(false);
  expect(byId.has("settings")).toBe(false);
  // What the main process reads is what the page wrote.
  const menus = [{ id: "view", label: "View", items: all }];
  expect(parseMenus(JSON.parse(JSON.stringify(menus)))).toEqual(JSON.parse(JSON.stringify(menus)));
});

test("what is not a menu is dropped", () => {
  expect(parseMenus("no")).toEqual([]);
  expect(parseMenus([{ id: 1, label: "x" }, null])).toEqual([]);
  const items = [{ id: "a", label: "A", accelerator: "not a key" }, 3, { id: "b" }, "line"];
  expect(parseMenus([{ id: "f", label: "File", items }])).toEqual([
    { id: "f", label: "File", items: [{ id: "a", label: "A", enabled: false }, "line"] },
  ]);
});
