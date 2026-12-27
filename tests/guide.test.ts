import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { chapterAt, chordIn, readChapter } from "../src/renderer/guide/model.ts";
import { loadFiles, readTexts } from "../src/renderer/guide/texts.ts";
import { Document, normalise } from "../src/renderer/markdown/document.ts";
import { CHAPTERS } from "../src/shared/guide.ts";
import { parseRoute, routeKey } from "../src/shared/route.ts";

const dir = path.join(import.meta.dirname, "..", "docs", "guide");
const languages = ["en", "fr"] as const;

test("the app has every chapter of the folder, in both languages", async () => {
  for (const [language, at] of [
    ["en", dir],
    ["fr", path.join(dir, "fr")],
  ] as const) {
    const files = fs.readdirSync(at).filter((name) => name.endsWith(".md") && name !== "README.md");
    expect(files.map((name) => name.slice(0, -3)).sort()).toEqual([...CHAPTERS].sort());
    const texts = readTexts(await loadFiles(language));
    for (const chapter of CHAPTERS) {
      expect(texts[chapter].title).not.toBe("");
      expect(texts[chapter].body.length).toBeGreaterThan(200);
    }
  }
});

test("a link between chapters leads to a chapter, and to a heading it has", async () => {
  for (const language of languages) {
    const texts = readTexts(await loadFiles(language));
    const anchors = (chapter: (typeof CHAPTERS)[number]) => new Document(normalise(texts[chapter].body)).headingsByName;
    for (const chapter of CHAPTERS) {
      for (const [, link = ""] of texts[chapter].body.matchAll(/\]\(([^)]+)\)/g)) {
        if (/^https:/.test(link)) continue;
        if (link.startsWith("#")) expect([...anchors(chapter).keys()]).toContain(link.slice(1));
        else {
          const to = chapterAt(link);
          expect(to, `${language}/${chapter}: ${link}`).not.toBeNull();
          if (to?.anchor) expect([...anchors(to.chapter).keys()]).toContain(to.anchor);
        }
      }
    }
  }
});

test("a section for the agents that are off is left out, to the next heading of its level", () => {
  const text = [
    ...["# Agents", "", "First.", "", "<!-- only with: codex gemini -->", "", "## Codex and Gemini", "", "Both."],
    ...["### Start", "Deeper.", "", "```", "## Not a heading", "```", "", "## Chat", "", "Last."],
  ].join("\r\n");
  const alone = readChapter(text);
  expect(alone.title).toBe("Agents");
  expect(alone.body).toBe("First.\n\n\n## Chat\n\nLast.");
  const both = readChapter(text, ["claude", "codex"]);
  expect(both.body).toContain("## Codex and Gemini\n\nBoth.\n### Start");
  expect(both.body).not.toContain("only with");
});

test("with Claude Code alone, nothing names another agent", async () => {
  for (const language of languages) {
    for (const { title, body } of Object.values(readTexts(await loadFiles(language)))) {
      expect(title + body).not.toMatch(/codex|gemini|chatgpt|antigravity/i);
    }
  }
});

test("codes that are keys, and those that are not", () => {
  expect(["Mod+K", "Mod+\\", "Ctrl+`", "Mod+Shift", "Up", "Esc", "E", "F10", "Alt+Down"].map(chordIn)).toEqual([
    ...["Mod+K", "Mod+\\", "Ctrl+`", "Mod+Shift", "ArrowUp", "Escape", "E", "F10", "Alt+ArrowDown"],
  ]);
  for (const code of ["/", "/acta:init", "T-42", "acta setup", "fri", "15/12", ".env", "NO_PROXY", "Mod+k"]) {
    expect(chordIn(code)).toBeNull();
  }
});

test("a chapter is a page the tabs keep", () => {
  expect(routeKey({ page: "guide", chapter: "vault" })).toBe("guide:vault");
  expect(parseRoute("guide:vault")).toEqual({ page: "guide", chapter: "vault" });
  expect(parseRoute("guide:claude-code")).toEqual({ page: "guide", chapter: "agent" });
  for (const wrong of ["guide", "guide:other", "guide:vault:1"]) expect(parseRoute(wrong)).toBeNull();
});
