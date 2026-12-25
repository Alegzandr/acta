import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { cut, DOCUMENT_MAX, readDocument, split } from "../src/core/files/document.ts";
import { newDocuments } from "../src/renderer/knowledge/new-documents.ts";
import { tempDir } from "./helpers.ts";

test("a first heading of level 1 is the title, and leaves the body", () => {
  expect(split("# Plan\n\n \nOne\n\nTwo\n", "notes")).toEqual({ title: "Plan", body: "One\n\nTwo\n" });
  expect(split("# Plan\r\n\r\nOne\r\n", "n")).toEqual({ title: "Plan", body: "One\r\n" });
  expect(split("# Plan", "n")).toEqual({ title: "Plan", body: "" });
  expect(split("# Plan\n  ", "n")).toEqual({ title: "Plan", body: "" });
  expect(split("# Plan\n    code\n", "n")).toEqual({ title: "Plan", body: "    code\n" });
});

test("without one, the name of the file is the title and the body is whole", () => {
  for (const text of ["One\n# Two\n", "## Two\nx", "#tag\nx", "\n# Late\n", "# \nx", ""]) {
    expect(split(text, "notes")).toEqual({ title: "notes", body: text });
  }
});

test("a long title is cut at a word", () => {
  const title = cut("word ".repeat(40));
  expect(title.length).toBeLessThanOrEqual(120);
  expect(title.endsWith("word")).toBe(true);
  expect([...cut("é".repeat(200))]).toHaveLength(120);
  expect(cut(`${"a".repeat(120)} b`)).toBe("a".repeat(120));
});

test("a file is text of at most a megabyte", async () => {
  const dir = tempDir();
  const read = (name: string, bytes: Buffer | string) => {
    fs.writeFileSync(path.join(dir, name), bytes);
    return readDocument(path.join(dir, name));
  };
  expect(await read("a.md", "\ufeff# T\nBody")).toEqual({ name: "a.md", title: "T", body: "Body" });
  expect(await read("Alexandre.v2.md", "é")).toEqual({ name: "Alexandre.v2.md", title: "Alexandre.v2", body: "é" });
  expect(await read("b.txt", "a\0b")).toEqual({ name: "b.txt", refused: "not_text" });
  // Not UTF-8 past the part looked at first, and a letter across its end.
  const late = Buffer.concat([Buffer.alloc(8 * 1024 + 10, "a"), Buffer.from([0xff, 0x61])]);
  expect(await read("c.txt", late)).toEqual({ name: "c.txt", refused: "not_text" });
  expect(await read("across.txt", `${"a".repeat(8 * 1024 - 1)}é`)).toMatchObject({ title: "across" });
  const big = Buffer.alloc(DOCUMENT_MAX + 10, "a");
  expect(await read("d.txt", big)).toEqual({ name: "d.txt", refused: "too_large", size: DOCUMENT_MAX + 10 });
  // What is no text is said so, whatever its size.
  expect(await read("e.bin", Buffer.alloc(DOCUMENT_MAX + 10))).toEqual({ name: "e.bin", refused: "not_text" });
  expect(await read("f.txt", big.subarray(0, DOCUMENT_MAX))).toMatchObject({ title: "f" });
  expect(await readDocument(dir)).toMatchObject({ refused: "unreadable" });
  expect(await readDocument(path.join(dir, "none.md"))).toEqual({ name: "none.md", refused: "unreadable" });
});

test("a document not saved is kept while a tab leads to it", () => {
  const text = (title: string) => ({ title, summary: "", body: "", base: 0 });
  const made = (title: string) => ({ text: text(title), projectId: 4 });
  const owner = { level: "project", id: 1 } as const;
  const first = newDocuments.add(made("First"), []);
  const second = newDocuments.add(made("Second"), [{ page: "newDocument", id: first, owner }]);
  newDocuments.set(first, text("Changed"));
  expect(newDocuments.get(first)).toEqual({ text: text("Changed"), projectId: 4 });
  newDocuments.add(made("Third"), [{ page: "newDocument", id: first, owner }]);
  expect(newDocuments.get(second)).toBeUndefined();
  newDocuments.set(second, text("Late"));
  expect(newDocuments.get(second)).toBeUndefined();
});
