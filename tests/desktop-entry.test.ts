import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { execValue, writeDesktopEntry } from "../src/main/desktop-entry.ts";
import { tempDir } from "./helpers.ts";

test("paths are quoted as the Desktop Entry specification asks", () => {
  expect(execValue("/home/alexandre/My Apps/Acta.AppImage")).toBe('"/home/alexandre/My Apps/Acta.AppImage"');
  expect(execValue('/a"b`c$d')).toBe('"/a\\\\"b\\\\`c\\\\$d"');
  expect(execValue("/a\\b")).toBe('"/a\\\\\\\\b"');
  expect(execValue("/100%")).toBe('"/100%%"');
  expect(execValue("/a\nb")).toBeNull();
});

test("the entry and icon are written once, and again when the AppImage moves", () => {
  const home = tempDir();
  const icon = Buffer.from("icon");
  expect(writeDesktopEntry("/apps/Acta.AppImage", icon, home)).toBe(true);
  expect(writeDesktopEntry("/apps/Acta.AppImage", icon, home)).toBe(false);
  expect(writeDesktopEntry("/other/Acta.AppImage", icon, home)).toBe(true);
  const entry = fs.readFileSync(path.join(home, "applications", "acta.desktop"), "utf8");
  expect(entry).toContain('Exec="/other/Acta.AppImage"\n');
});
