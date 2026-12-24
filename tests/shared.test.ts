import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { PreferencesFile } from "../src/main/preferences.ts";
import en from "../src/shared/i18n/en.json";
import fr from "../src/shared/i18n/fr.json";
import { translate } from "../src/shared/i18n/index.ts";
import { compactTime, dayTitle, longTime } from "../src/shared/i18n/time.ts";
import { DEFAULTS, parsePreferences } from "../src/shared/preferences.ts";
import { tempDir } from "./helpers.ts";

test("both languages hold the same keys and placeholders", () => {
  const placeholders = (message: unknown) =>
    [...new Set(JSON.stringify(message).match(/\{\w+\}/g) ?? [])].filter((p) => p !== "{n}").sort();
  expect(Object.keys(fr).sort()).toEqual(Object.keys(en).sort());
  for (const [key, message] of Object.entries(en)) {
    expect(placeholders((fr as Record<string, unknown>)[key]), key).toEqual(placeholders(message));
  }
});

test("plurals and numbers follow the language", () => {
  expect(translate("en", "due.overdue", { n: 0 })).toBe("Overdue by 0 days");
  expect(translate("en", "due.overdue", { n: 1 })).toBe("Overdue by 1 day");
  expect(translate("fr", "due.overdue", { n: 1 })).toMatch(/jour$/);
  expect(translate("en", "due.overdue", { n: 1200 })).toContain("1,200");
  expect(translate("fr", "due.overdue", { n: 1200 })).toContain("1\u202f200");
});

test("times read as people say them", () => {
  const now = new Date(2026, 11, 24, 18, 0).getTime();
  const at = (...date: [number, number, number, number, number]) => new Date(...date).getTime();
  expect(longTime("en", now - 20_000, now)).toBe("just now");
  expect(longTime("en", at(2026, 11, 24, 17, 48), now)).toBe("12 min ago");
  expect(longTime("en", at(2026, 11, 23, 14, 5), now)).toBe("yesterday 14:05");
  expect(longTime("en", at(2026, 10, 3, 9, 0), now)).toBe("3 Nov 2026");
  expect(longTime("fr", at(2026, 7, 1, 9, 0), now)).toBe("le 1er août 2026");
  expect(compactTime("en", at(2026, 10, 3, 9, 0), now)).toBe("3 Nov");
  expect(compactTime("en", at(2025, 10, 3, 9, 0), now)).toBe("Nov 2025");
  expect(dayTitle("fr", now, now)).toBe("Aujourd’hui");
});

test("damaged preferences give usable ones", () => {
  expect(parsePreferences("nonsense")).toEqual(DEFAULTS);
  const parsed = parsePreferences({
    theme: "pink",
    language: "fr",
    sidebarWidth: 1e9,
    folded: ["P-1", "Secret title", 4],
    route: { page: "topic", id: "1" },
  });
  expect(parsed).toEqual({ ...DEFAULTS, language: "fr", sidebarWidth: 1200, folded: ["P-1"] });
});

test("preferences are kept", () => {
  const dir = tempDir();
  const file = new PreferencesFile(dir);
  file.update({ theme: "dark", route: { page: "epic", id: 3 } });
  file.flush();
  expect(new PreferencesFile(dir).value).toMatchObject({ theme: "dark", route: { page: "epic", id: 3 } });
  expect(fs.readdirSync(dir)).toEqual([path.basename("preferences.json")]);
});
