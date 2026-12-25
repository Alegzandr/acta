import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { PreferencesFile } from "../src/main/preferences.ts";
import en from "../src/shared/i18n/en.json";
import fr from "../src/shared/i18n/fr.json";
import { named, translate, translator } from "../src/shared/i18n/index.ts";
import { compactTime, dayTitle, longTime, momentTime } from "../src/shared/i18n/time.ts";
import { DEFAULTS, parsePreferences } from "../src/shared/preferences.ts";
import { type Provider, promptFor } from "../src/shared/providers.ts";
import { parseRoute, type Route, routeKey } from "../src/shared/route.ts";
import { tempDir } from "./helpers.ts";

test("both languages hold the same keys and placeholders", () => {
  const placeholders = (message: unknown) =>
    [...new Set(JSON.stringify(message).match(/\{\w+\}/g) ?? [])]
      .map((p) => (p === "{Agent}" ? "{agent}" : p))
      .filter((p, i, all) => p !== "{n}" && all.indexOf(p) === i)
      .sort();
  expect(Object.keys(fr).sort()).toEqual(Object.keys(en).sort());
  for (const [key, message] of Object.entries(en)) {
    expect(placeholders((fr as Record<string, unknown>)[key]), key).toEqual(placeholders(message));
  }
});

test("a text names the one agent that is on, or none of them when several are", () => {
  const several = Object.keys(en).filter((key) => key.endsWith(".several"));
  for (const key of several) expect(en, key).toHaveProperty([key.slice(0, -".several".length)]);
  for (const catalogue of [en, fr]) for (const key of several) expect(catalogue).toHaveProperty([key]);
  const say = (providers: Provider[], args?: Record<string, string>) =>
    translate({ language: "en", providers }, "quit.body", { project: "Atelier", ...args });
  expect(say(["claude"])).toBe("Claude Code is still running in the terminal of Atelier.");
  expect(say(["codex"])).toBe("Codex is still running in the terminal of Atelier.");
  expect(say(["codex", "claude"])).toBe("An agent is still running in the terminal of Atelier.");
  expect(say(["codex", "claude"], named("gemini"))).toBe("Gemini is still running in the terminal of Atelier.");
  // Without words of its own for several, it still reads.
  const readers = { en: "The agent could not be started. Try again.", fr: expect.stringMatching(/^L’agent /) };
  for (const language of ["en", "fr"] as const) {
    expect(translate({ language, providers: ["codex", "gemini"] }, "terminal.failed")).toEqual(readers[language]);
  }
});

test("the agents in use: Claude Code alone until something else is chosen", () => {
  expect(DEFAULTS.providers).toEqual(["claude"]);
  expect(parsePreferences({ language: "fr" }).providers).toEqual(["claude"]);
  expect(parsePreferences({ providers: ["codex", "copilot", "codex", "claude"] }).providers).toEqual([
    "codex",
    "claude",
  ]);
  expect(parsePreferences({ providers: [] }).providers).toEqual(["claude"]);
});

test("Acta's commands are asked of each agent in its own way", () => {
  expect(promptFor("claude", "/acta:triage N-4")).toBe("/acta:triage N-4");
  expect(promptFor("codex", "/acta:triage N-4")).toBe("$acta:triage N-4");
  expect(promptFor("gemini", "/acta:triage")).toBe("Use the triage skill of the acta plugin.");
  expect(promptFor("gemini", "/acta:transcript R-3")).toBe("Use the transcript skill of the acta plugin, with: R-3.");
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
  // The year that ends does not take the days of last month with it.
  const january = at(2027, 0, 8, 9, 0);
  expect(compactTime("en", at(2026, 11, 18, 9, 0), january)).toBe("18 Dec");
  expect(compactTime("fr", at(2026, 7, 1, 9, 0), january)).toBe("1er août");
  expect(compactTime("en", at(2026, 5, 18, 9, 0), january)).toBe("Jun 2026");
  expect(momentTime("en", at(2026, 11, 24, 14, 5), now)).toBe("Today, 14:05");
  expect(momentTime("fr", at(2026, 11, 23, 14, 5), now)).toBe("Hier à 14:05");
  expect(momentTime("fr", at(2026, 11, 21, 14, 5), now)).toBe("Lundi à 14:05");
  expect(momentTime("en", at(2026, 10, 3, 9, 0), now)).toBe("3 Nov 2026, 09:00");
  expect(dayTitle("fr", now, now)).toBe("Aujourd’hui");
});

test("damaged preferences give usable ones", () => {
  expect(parsePreferences("nonsense")).toEqual(DEFAULTS);
  const parsed = parsePreferences({
    theme: "pink",
    language: "fr",
    zoom: 137,
    layout: {
      v: 1,
      areas: { left: { size: 1e9, groups: [] } },
      page: { groups: [{ tabs: ["topic:1", "Secret title"] }] },
    },
    folded: ["P-1", "Secret title", 4],
  });
  const { layout, ...rest } = parsed;
  expect({ ...rest, layout: null }).toEqual({ ...DEFAULTS, language: "fr", folded: ["P-1"] });
  expect([layout?.areas.left.size, layout?.page.groups]).toEqual([4000, [{ tabs: ["topic:1"], active: 0 }]]);
});

test("the translator of a language is one function: what is drawn with it is drawn once", () => {
  expect(translator("fr")).toBe(translator("fr"));
  expect([translator("en")("common.close"), translator("fr")("common.close")]).toEqual(["Close", "Fermer"]);
});

test("the last version is kept, also from Acta 0.7, and nothing else in its place", () => {
  const last = (value: unknown) => parsePreferences(value).lastVersion;
  expect(last({ lastVersion: "0.8.0" })).toBe("0.8.0");
  expect(last({ last_version: "0.7.0" })).toBe("0.7.0");
  expect(last({ lastVersion: "1.0.0-rc.1" })).toBe("1.0.0-rc.1");
  expect(last({ lastVersion: "Alexandre wrote" })).toBeNull();
  expect(last({})).toBeNull();
});

test("what was chosen for dictation in Acta 0.7 is kept, except the macOS recogniser", () => {
  const { voice } = parsePreferences({
    voice_engine: "whisper",
    voice_model: "small",
    voice_language: "fr",
    voice_no_gpu: true,
  });
  expect(voice).toEqual({ engine: "whisper", model: "small", language: "fr", gpu: false });
  expect(parsePreferences({ voice_engine: "macos" }).voice).toEqual(parsePreferences({}).voice);
});

test("preferences are kept", () => {
  const dir = tempDir();
  const file = new PreferencesFile(dir);
  file.update({ theme: "dark", zoom: 150 });
  file.flush();
  expect(new PreferencesFile(dir).value).toMatchObject({ theme: "dark", zoom: 150 });
  expect(fs.readdirSync(dir)).toEqual([path.basename("preferences.json")]);
});

test("a page has a key without its title or its path, and is found again from it", () => {
  const routes: Route[] = [
    { page: "topic", id: 42 },
    { page: "vault", id: null },
    { page: "vault", id: 2 },
    { page: "questions", owner: { level: "epic", id: 3 } },
    { page: "settings" },
    { page: "week" },
  ];
  expect(routes.map(routeKey)).toEqual(["topic:42", "vault:all", "vault:2", "questions:epic:3", "settings", "week"]);
  expect(routes.map((route) => parseRoute(routeKey(route) ?? ""))).toEqual(routes);
  expect(routeKey({ page: "file", folder: 1, path: "/home/alexandre/plan.md", from: null })).toBeNull();
  for (const wrong of ["", "topic", "topic:0", "topic:1:2", "settings:1", "questions:4", "file:1", "topic:all"]) {
    expect(parseRoute(wrong)).toBeNull();
  }
});
