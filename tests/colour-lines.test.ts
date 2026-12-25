/** The colours of a file, as its lines ask for them. */
import { expect, test } from "vitest";
import { languageOfFile } from "../src/renderer/markdown/highlight.ts";
import { Colours, pack, plainLines } from "../src/renderer/repo/colour-lines.ts";

async function coloursOf(text: string, language = "ts"): Promise<Colours> {
  const plain = plainLines(text);
  return new Colours(plain, await pack(plain, language));
}
const drawn = (colours: Colours, row: number, line: string, cut = false) =>
  colours.of(row, line, cut).map(({ from, to, role }) => [line.slice(from, to), role]);

const TEXT = ["/* Written by", "   Alexandre */", "const port = 8080;", "", "  // done"];

test("a line has the colours of what it is in, however far above that starts", async () => {
  const colours = await coloursOf(TEXT.join("\n"));
  expect(drawn(colours, 1, "   Alexandre */")).toEqual([["   Alexandre */", "comment"]]);
  expect(drawn(colours, 2, "const port = 8080;")).toEqual([
    ["const", "keyword"],
    ["8080", "constant"],
  ]);
  expect(drawn(colours, 3, "")).toEqual([]);
  expect(drawn(colours, 4, "  // done")).toEqual([["// done", "comment"]]);
});

test("Windows line ends and a line that is cut change nothing", async () => {
  const colours = await coloursOf(TEXT.join("\r\n"));
  expect(drawn(colours, 2, "const port = 8080;\r")).toHaveLength(2);
  expect(drawn(colours, 2, "const po", true)).toEqual([["const", "keyword"]]);
  // Another text, not the start of this one.
  expect(drawn(colours, 2, "const po")).toEqual([]);
});

test("while a file changes, a line that moved keeps its colours and a new one has none", async () => {
  const colours = await coloursOf(TEXT.join("\n"));
  expect(drawn(colours, 7, "const port = 8080;")).toHaveLength(2);
  expect(drawn(colours, 2, "const host = 1;")).toEqual([]);
  expect(drawn(colours, 99, "")).toEqual([]);
});

test("a line of a minified file draws plain", async () => {
  const line = "let a=1;".repeat(400);
  expect((await coloursOf(line)).of(0, line)).toEqual([]);
});

test("the name of a file says its language", () => {
  const names = {
    "src/webhook.ts": "ts",
    "Web/App.CSPROJ": "xml",
    "infra/Dockerfile": "docker",
    "Dockerfile.dev": "docker",
    Makefile: "make",
    ".env.local": "env",
    "a.patch": "patch",
    "notes.txt": null,
    LICENSE: null,
    "main.tf": null,
    "archive.constructor": null,
  };
  for (const [name, language] of Object.entries(names)) expect(languageOfFile(name), name).toBe(language);
});
