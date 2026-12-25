/** The files a text names, before the disk says which are there. */
import { expect, test } from "vitest";
import { filesInMarkdown, filesInWords } from "../src/shared/named-files.ts";

const inText = (text: string) => filesInMarkdown(text).map(({ path, line }) => (line === null ? path : [path, line]));

test("paths and file names are found in code, in words and in links", () => {
  expect(inText("Retry in `src/webhook.ts:42`, see src/queue.ts and README.md.")).toEqual([
    ["src/webhook.ts", 42],
    "src/queue.ts",
    "README.md",
  ]);
  expect(inText("[the plan](docs/plan.md#L7-L9) (infra/Dockerfile), src\\api\\main.cs:3:14")).toEqual([
    ["docs/plan.md", 7],
    "infra/Dockerfile",
    ["src\\api\\main.cs", 3],
  ]);
  expect(inText("`app/[id]/page.tsx`")).toContain("app/[id]/page.tsx");
});

test("what no file is called is not looked for", () => {
  for (const text of ["https://example.com/a.ts", "`npm`", "1.5/2.0", "v1.2", "a - b / c", "", "...", "//"]) {
    expect(inText(text), text).toEqual([]);
  }
  expect(inText("```ts\nimport './a.ts'\n```\nthen b.ts")).toEqual(["b.ts"]);
});

test("a word says where it stands", () => {
  const text = "See src/a.ts, then src/b.ts!";
  expect(filesInWords(text).map((file) => text.slice(file.start, file.start + file.text.length))).toEqual([
    "src/a.ts",
    "src/b.ts",
  ]);
});

test("a text made to be slow is read at once", () => {
  const n = 100_000;
  const start = performance.now();
  for (const text of [`${".".repeat(n)}x`, "`".repeat(n), "~".repeat(n), "a/".repeat(n), "`a".repeat(n)]) {
    filesInMarkdown(text);
  }
  expect(performance.now() - start).toBeLessThan(1_000);
});
