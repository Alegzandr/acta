import { expect, test } from "vitest";
import { chordsOf, type Press, shownKeys } from "../src/renderer/commands/keys.ts";
import { COMMANDS, keymap, keysOf, menuLabel, paletteLabel } from "../src/renderer/commands/registry.ts";
import { matching, shortcutGroups } from "../src/renderer/pages/shortcut-groups.ts";
import { keptByApp } from "../src/renderer/terminal/keys.ts";
import { translator } from "../src/shared/i18n/index.ts";

const press = (key: string, code: string, held = ""): Press => ({
  ...{ key, code, ctrlKey: held.includes("c"), altKey: held.includes("a") },
  ...{ shiftKey: held.includes("s"), metaKey: held.includes("m") },
});
const run = (mac: boolean, one: Press) =>
  chordsOf(one, mac)
    .flatMap((chord) => keymap(mac).get(chord) ?? [])
    .map(({ id }) => id);

test("each command has one entry, and words in both languages", () => {
  expect(new Set(COMMANDS.map(({ id }) => id)).size).toBe(COMMANDS.length);
  for (const language of ["en", "fr"] as const) {
    const t = translator(language);
    for (const command of COMMANDS) {
      const shown = { args: { a: "Alexandre", b: "Alexandre", id: "K-1" } };
      expect(menuLabel(command, t, shown), command.id).toMatch(/^[^{}]+$/);
      expect(paletteLabel(command, t, shown), command.id).toMatch(/^[^{}]+$/);
    }
  }
});

test("a view is named in the menu, and shown or hidden in the palette", () => {
  const t = translator("en");
  const files = COMMANDS.find(({ id }) => id === "view.toggle.files");
  if (!files) throw new Error("no such command");
  expect(menuLabel(files, t)).toBe("Files");
  expect(paletteLabel(files, t, { checked: true })).not.toBe(paletteLabel(files, t, { checked: false }));
});

test("two commands of the whole app never share a key", () => {
  // The others are those of a page or of a row, where the same key means what is under it.
  const wide = new Set(["file", "view", "go", "tools", "help"]);
  for (const mac of [false, true]) {
    for (const [chord, commands] of keymap(mac)) {
      const apart = commands.filter(({ home }) => wide.has(home));
      expect(apart.length, `${chord}: ${apart.map(({ id }) => id)}`).toBeLessThan(2);
    }
  }
});

test("keys are read on any layout", () => {
  expect(run(false, press("k", "KeyK", "c"))).toEqual(["palette"]);
  expect(run(false, press("K", "KeyK", "cs"))).toEqual(["palette"]);
  // AZERTY: letters by their character, digits by their place.
  expect(run(false, press("w", "KeyZ", "c"))).toEqual(["tab.close"]);
  expect(run(false, press("à", "Digit0", "c"))).toEqual(["zoom.reset"]);
  expect(run(false, press("&", "Digit1", "c"))).toEqual(["focus.projects"]);
  expect(run(false, press("²", "Backquote", "c"))).toEqual(["view.toggle.terminal"]);
  // Zoom: "+" with or without Shift, on the number pad too.
  expect(run(false, press("+", "Equal", "cs"))).toEqual(["zoom.in"]);
  expect(run(false, press("+", "BracketRight", "c"))).toContain("zoom.in");
  expect(run(false, press("-", "NumpadSubtract", "c"))).toEqual(["zoom.out"]);
  // AltGr types a character.
  expect(chordsOf({ ...press("|", "Digit6", "ca"), getModifierState: () => true }, false)).toEqual([]);
});

test("on macOS, Cmd is the key and Ctrl is another one", () => {
  expect(run(true, press("k", "KeyK", "m"))).toEqual(["palette"]);
  expect(run(true, press("k", "KeyK", "c"))).toEqual([]);
  expect(run(true, press("Tab", "Tab", "c"))).toEqual(["tab.next"]);
  expect(run(true, press("[", "BracketLeft", "m"))).toEqual(["back"]);
  expect(run(true, press("=", "Equal", "m"))).toEqual(["zoom.in"]);
  expect(run(true, press("+", "Equal", "ms"))[0]).toBe("terminal.larger");
  expect(run(true, press("_", "Minus", "ms"))[0]).toBe("terminal.smaller");
  // Option types a character: the letter is known by its place.
  expect(run(true, press("∆", "KeyJ", "ma"))).toEqual(["view.toggle.free_claude"]);
});

test("keys are shown as the keyboard names them", () => {
  expect(shownKeys("Mod+Shift+K", { mac: false, language: "fr" })).toBe("Ctrl Maj K");
  expect(shownKeys("Mod+Shift+K", { mac: true, language: "en" })).toBe("⌘ ⇧ K");
  expect(shownKeys("Alt+ArrowLeft", { mac: false, language: "en" })).toBe("Alt ←");
});

test("in the terminal, Claude Code keeps what is its own", () => {
  const letters = [..."KJHBEG"];
  for (const letter of letters) expect(keptByApp(press(letter, `Key${letter}`, "cs"), false)).toBe(true);
  for (const letter of ["k", "w", "t", "p", "o", "d", "l", "n", "b"]) {
    expect(keptByApp(press(letter, `Key${letter.toUpperCase()}`, "c"), false), letter).toBe(false);
  }
  expect(keptByApp(press("-", "Minus", "c"), false)).toBe(false);
  expect(keptByApp(press("=", "Equal", "c"), false)).toBe(true);
});

test("the shortcuts page lists every key of the menus, and is filtered by name", () => {
  const t = translator("en");
  const groups = shortcutGroups(t, { mac: false });
  const rows = groups.flatMap((group) => group.rows);
  expect(rows.every(({ keys }) => keys.length > 0)).toBe(true);
  const keys = (label: string) => rows.find((row) => row.label === label)?.keys;
  expect(keys("Search…")).toEqual(["Mod+K", "Mod+Shift+K"]);
  expect(keys("Close tab")).toEqual(["Mod+W"]);
  expect(keys("Redo")).toEqual(["Mod+Shift+Z", "Mod+Y"]);
  expect(keys("Next tab")).toEqual(["Ctrl+Tab"]);
  for (const command of COMMANDS.filter(({ home }) => home !== "row" && home !== "settings")) {
    if (keysOf(command, false).length > 0) expect(keys(menuLabel(command, t)), command.id).toBeDefined();
  }
  const hits = matching(groups, " TERMINAL ").flatMap((group) => group.rows.map(({ label }) => label));
  expect(hits).toContain("Terminal");
  expect(hits).not.toContain("New topic");
  expect(matching(groups, "zzz")).toEqual([]);
  // The keys of the menu bar itself, which macOS draws, and those of Linux alone.
  expect(keys("Menu bar")).toEqual(["Alt", "F10"]);
  const keysOn = (platform: { mac: boolean; linux?: boolean }, label: string) =>
    shortcutGroups(t, platform).flatMap((group) => group.rows.filter((row) => row.label === label))[0]?.keys;
  expect(keysOn({ mac: true }, "Menu bar")).toBeUndefined();
  expect(keysOn({ mac: false, linux: true }, "Quit Acta")).toEqual(["Mod+Q"]);
  expect(keysOn({ mac: false }, "Quit Acta")).toBeUndefined();
  expect(keys("Mark question answered")).toEqual(["A"]);
});
