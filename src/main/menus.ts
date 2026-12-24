/**
 * The system's menu bar on macOS: the page's own menus, with those every Mac
 * app has around them (docs/design/menus.md 4.10.5).
 */
import { Menu, type MenuItemConstructorOptions } from "electron";
import { translate } from "../shared/i18n/index.ts";
import type { NativeItem, NativeMenu } from "../shared/menus.ts";
import type { Language } from "../shared/preferences.ts";

const ROLES = ["cut", "copy", "paste", "selectAll"];
const DEEPEST = 2;
const text = (value: unknown, max = 500): value is string => typeof value === "string" && value.length <= max;

/** What the page sent, without what is not a menu. */
export function parseMenus(value: unknown): NativeMenu[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((menu) => {
    const { id, label, items } = (menu ?? {}) as Partial<NativeMenu>;
    return text(id) && text(label) ? [{ id, label, items: parseItems(items, 0) }] : [];
  });
}

function parseItems(value: unknown, depth: number): NativeItem[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 200).flatMap((item): NativeItem[] => {
    if (item === "line") return [item];
    const { id, label, enabled, checked, accelerator, role, items } = (item ?? {}) as Exclude<NativeItem, "line">;
    if (!text(id) || !text(label)) return [];
    return [
      {
        ...{ id, label, enabled: enabled === true },
        ...(typeof checked === "boolean" && { checked }),
        // A wrong one would throw.
        ...(text(accelerator, 60) && /^(?:[A-Za-z]+\+)*(?:[A-Za-z]+\d*|[!-~])$/.test(accelerator) && { accelerator }),
        ...(role && ROLES.includes(role) && { role }),
        ...(Array.isArray(items) && depth < DEEPEST && { items: parseItems(items, depth + 1) }),
      },
    ];
  });
}

function template(items: NativeItem[], choose: (id: string) => void): MenuItemConstructorOptions[] {
  return items.map((item): MenuItemConstructorOptions => {
    if (item === "line") return { type: "separator" };
    const { id, label, enabled, checked, accelerator, role } = item;
    if (role) return { role, label };
    if (item.items) return { label, enabled, submenu: template(item.items, choose) };
    return {
      ...{ label, enabled, click: () => choose(id) },
      ...(accelerator && { accelerator }),
      ...(checked !== undefined && { type: "checkbox", checked }),
    };
  });
}

/** `menus` empty: before the page has any, or without a database. */
export function menuTemplate(
  menus: NativeMenu[],
  language: Language,
  choose: (id: string) => void,
): MenuItemConstructorOptions[] {
  const t = (key: Parameters<typeof translate>[1]) => translate(language, key);
  const line = { type: "separator" } as const;
  const hasPage = menus.length > 0;
  const app: MenuItemConstructorOptions = {
    label: "Acta",
    submenu: [
      ...(hasPage
        ? [
            { label: t("cmd.about"), click: () => choose("about") },
            line,
            { label: t("menu.app.settings"), accelerator: "Command+,", click: () => choose("settings") },
            line,
          ]
        : []),
      { role: "services", label: t("menu.app.services") },
      line,
      { role: "hide", label: t("menu.app.hide") },
      { role: "hideOthers", label: t("menu.app.hide_others") },
      { role: "unhide", label: t("menu.app.show_all") },
      line,
      { role: "quit", label: t("cmd.quit") },
    ],
  };
  const edit: MenuItemConstructorOptions = {
    label: t("menu.edit"),
    submenu: [
      { role: "cut", label: t("md.cut") },
      { role: "copy", label: t("md.copy") },
      { role: "paste", label: t("md.paste") },
      { role: "selectAll", label: t("cmd.select_all") },
    ],
  };
  const window: MenuItemConstructorOptions = {
    label: t("menu.window"),
    role: "window",
    submenu: [
      { role: "minimize", label: t("menu.window.minimize") },
      { role: "zoom", label: t("menu.window.zoom") },
    ],
  };
  const own = menus.map(({ id, label, items }): MenuItemConstructorOptions & { id: string } => ({
    ...{ id, label, submenu: template(items, choose) },
    ...(id === "help" && { role: "help" }),
  }));
  const help = own.filter(({ id }) => id === "help");
  const others = own.filter(({ id }) => id !== "help");
  return [app, ...(hasPage ? others : [edit]), window, ...help];
}

export function setMenus(menus: NativeMenu[], language: Language, choose: (id: string) => void): void {
  Menu.setApplicationMenu(Menu.buildFromTemplate(menuTemplate(menus, language, choose)));
}
