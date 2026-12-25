import { describe, expect, it } from "vitest";
import {
  candidateQuery,
  compare,
  type FlagFacts,
  flagMarker,
  flagsOf,
  type MemoryText,
  normalize,
  type Profile,
  profile,
  THRESHOLDS,
  type Thresholds,
} from "../src/core/kb-quality.ts";
import { appendSection, outline, replaceSection, sectionText } from "../src/core/sections.ts";
import { tickAt } from "../src/core/tasks.ts";
import pairs from "./fixtures/kb-pairs.json";

const text = ([title = "", summary = "", body = ""]: string[]): MemoryText => ({ title, summary, body });
const p = (...fields: string[]) => profile(text(fields));

describe("the normal form of a memory", () => {
  it("folds accents, drops stop words and keeps code whole", () => {
    expect(normalize("Les fichiers configurés de l'élève")).toEqual(["fichi", "configur", "elev"]);
    expect(normalize("The files are configured")).toEqual(["fil", "configur"]);
    expect(normalize("Run `cargo test  --workspace` in src/store/kb.rs on CI with --jobs 4")).toEqual([
      "run",
      "`cargo test --workspace`",
      "src/store/kb.rs",
      "ci",
      "--jobs",
      "4",
    ]);
    expect(normalize("Version v0.43.0, port 8080.")).toEqual(["version", "0.43.0", "port", "8080"]);
    expect(normalize("Cargo.toml e.g. db")).toEqual(["cargo.toml", "db"]);
    expect(normalize("C:\\dev\\acta")).toEqual(["c:/dev/acta"]);
  });

  it.each([
    "Don't run the tests in parallel",
    "Never commit on main",
    "Avoid the global allocator",
    "The flag is deprecated",
    "Use rustls instead of OpenSSL",
    "Ne pas lancer les tests en parallèle",
    "Il ne faut plus utiliser ce script",
    "Éviter le cache global",
    "Utiliser rustls au lieu d\u2019OpenSSL",
    "Cette option est obsolète",
  ])("sees a negation in %j", (title) => {
    expect(p(title).negated).toBe(true);
  });

  it.each(["Run the tests in parallel", "Plus de tests en parallèle", "Notes for Alexandre"])(
    "sees no negation in %j",
    (title) => {
      expect(p(title).negated).toBe(false);
    },
  );
});

describe("the comparison of two memories", () => {
  it("names why they may contradict each other", () => {
    const signal = (a: Profile, b: Profile) => compare(a, b).signal;
    expect(signal(p("Request timeout", "The timeout is 30 s"), p("Request timeout", "The timeout is 60 s"))).toEqual({
      kind: "value",
      anchor: "timeout",
    });
    expect(signal(p("Telemetry", "It is enabled by default"), p("Telemetry", "It is disabled by default"))).toEqual({
      kind: "antonym",
      words: ["enable", "disable"],
    });
    const does = p("Parallel tests", "Run the tests in parallel");
    const doesNot = p("Parallel tests", "Do not run the tests in parallel");
    expect(compare(does, doesNot)).toMatchObject({ signal: { kind: "polarity" }, verdict: "conflict" });
    // A negation reaches no further than its clause.
    expect(p("No. Run the tests").negatedWords.size).toBe(0);
  });

  it("tells the same, however it is typed, from something else", () => {
    const a = p("Release checklist", "Steps before tagging", "Bump, changelog, tag.");
    expect(compare(a, p("Release  checklist", "steps before tagging", "bump changelog tag")).verdict).toBe("same");
    const other = compare(a, p("Font licence", "Inter is under the OFL", "See LICENSE."));
    expect(other.verdict).toBe("unrelated");
    expect(other.score).toBeLessThan(THRESHOLDS.related);
    expect(compare(p(""), p("")).score).toBe(0);
  });

  it("looks for candidates by quoted prefixes, longest first", () => {
    expect(candidateQuery(text(["Keychain entry", `Alexandre's "key" OR name`]))).toBe(
      '"alexandr"* OR "keychain"* OR "entry"* OR "key"* OR "nam"*',
    );
    expect(candidateQuery(text(["the"]))).toBeNull();
    const many = Array.from({ length: 40 }, (_, i) => `wor${String.fromCharCode(97 + (i % 26))}d${"o".repeat(i)}`);
    expect(candidateQuery(text([many.join(" ")]))?.split(" OR ")).toHaveLength(32);
  });
});

/**
 * 88 pairs of memories, half English and half French, labelled by hand before
 * the checker first ran on them (ADR 0015, 3).
 */
describe("the labelled pairs", () => {
  const all = pairs.map(({ language, label, a, b }) => ({ language, label, a: p(...a), b: p(...b) }));
  const english = all.filter((pair) => pair.language === "en");
  const french = all.filter((pair) => pair.language === "fr");

  /** Precision and recall of the duplicates, then of the conflicts. */
  function measure(on: typeof all, limits: Thresholds) {
    const said = on.map(({ a, b, label }) => ({ label, verdict: compare(a, b, limits).verdict }));
    return (["duplicate", "conflict"] as const).flatMap((label) => {
      const is = (verdict: string) => verdict === label || (label === "duplicate" && verdict === "same");
      const right = said.filter((s) => s.label === label && is(s.verdict)).length;
      const ratio = (n: number) => (n === 0 ? 1 : right / n);
      return [ratio(said.filter((s) => is(s.verdict)).length), ratio(said.filter((s) => s.label === label).length)];
    }) as [number, number, number, number];
  }

  it("are half English, half French, with enough of each kind", () => {
    expect([english.length, french.length]).toEqual([44, 44]);
    for (const half of [english, french]) {
      for (const label of ["duplicate", "conflict"]) {
        expect(half.filter((pair) => pair.label === label).length).toBeGreaterThanOrEqual(10);
      }
    }
  });

  it("give the figures of ADR 0015", () => {
    expect(measure(all, THRESHOLDS).map((n) => n.toFixed(2))).toEqual(["0.96", "0.89", "0.91", "0.88"]);
  });

  it("meet its targets with thresholds tuned on the other language", () => {
    const f1 = (precision: number, recall: number) =>
      precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
    const tune = (on: typeof all) => {
      let best = { score: -1, limits: THRESHOLDS };
      for (let d = 6; d <= 16; d++) {
        for (let c = 4; c <= 12; c++) {
          const limits = { duplicate: d * 0.05, related: Math.max(0, d * 0.05 - 0.15), conflict: c * 0.05 };
          const [dp, dr, cp, cr] = measure(on, limits);
          const score = f1(dp, dr) + f1(cp, cr);
          if (score >= best.score - 1e-12) best = { score, limits };
        }
      }
      return best.limits;
    };
    for (const [train, held] of [
      [english, french],
      [french, english],
    ] as const) {
      const [dp, dr, cp, cr] = measure(held, tune(train));
      expect(Math.min(dp, dr)).toBeGreaterThanOrEqual(0.8);
      expect(Math.min(cp, cr)).toBeGreaterThanOrEqual(0.6);
    }
  });
});

describe("flags", () => {
  const facts: FlagFacts = {
    kind: "memory",
    verifiedDaysAgo: 140,
    topicStatus: "done",
    pairs: [
      { kind: "duplicate", id: 4 },
      { kind: "conflict", id: 9 },
    ],
    folderRemoved: true,
  };

  it("come most telling first, as short markers", () => {
    const markers = flagsOf(facts).map(flagMarker);
    expect(markers).toEqual(["?conflict K-9", "?dup K-4", "?folder removed", "?topic done", "?old 140d"]);
    expect(Math.max(...markers.map((m) => m.length))).toBeLessThanOrEqual(30);
  });

  it("do not age a document, nor a memory of 89 days", () => {
    const quiet: FlagFacts = { ...facts, pairs: [], topicStatus: "active", folderRemoved: false };
    expect(flagsOf({ ...quiet, kind: "document" })).toEqual([]);
    expect(flagsOf({ ...quiet, verifiedDaysAgo: 89 })).toEqual([]);
    expect(flagsOf({ ...quiet, verifiedDaysAgo: 90 })).toEqual([{ kind: "old", days: 90 }]);
  });
});

describe("the sections of a body", () => {
  const doc =
    "Intro line\n\n# Overview\nText\n\n# Crates\n## acta-core\nCore\n## acta-app\n```\n# not a heading\n```\n# Crates\nDuplicate\n";
  const numbers = (body: string) => outline(body).map((s) => s.number);

  it("are numbered by their place, code aside", () => {
    expect(outline(doc).map((s) => [s.number, s.title])).toEqual([
      ["1", "Overview"],
      ["2", "Crates"],
      ["2.1", "acta-core"],
      ["2.2", "acta-app"],
      ["3", "Crates"],
    ]);
    const [, crates, , app, last] = outline(doc);
    expect([crates?.end, app?.end]).toEqual([last?.start, last?.start]);
    expect(last?.bytes).toBe("# Crates\nDuplicate\n".length);
    expect(sectionText(doc, "2.2")).toContain("# not a heading");
    expect(sectionText(doc, "3")).toBe("# Crates\nDuplicate\n");
    expect(sectionText(doc, "9")).toBeNull();
    expect(numbers("no headings at all")).toEqual([]);
    expect(numbers("#hashtag\n    # indented code\n####### seven\n")).toEqual([]);
    expect(outline("## Closed ##\r\nText\r\n#\r\n").map((s) => s.title)).toEqual(["Closed", ""]);
  });

  it.each([
    ["# A\n### C\n## D\n", ["1", "1.1", "1.2"]],
    ["## A\n# B\n", ["1", "2"]],
    ["# A\n## B\n#### C\n### D\n# E\n", ["1", "1.1", "1.1.1", "1.1.2", "2"]],
  ])("never repeat a number: %j", (body, expected) => {
    expect(numbers(body)).toEqual(expected);
  });

  it("are replaced one at a time", () => {
    const only = replaceSection(doc, "2", "\nOnly one now.\n");
    expect(only?.title).toBe("Crates");
    expect(only?.body).toBe("Intro line\n\n# Overview\nText\n\n# Crates\n\nOnly one now.\n\n# Crates\nDuplicate\n");
    const renamed = replaceSection(doc, "1", "", " Summary ");
    expect(renamed?.title).toBe("Summary");
    expect(renamed?.body).toContain("# Summary\n\n# Crates");
    expect(replaceSection(doc, "9", "x")).toBeNull();
  });

  it("keep a heading as it was written, closing signs or not", () => {
    const titles = "## C#\n## F# ##\n## ##\n## A #b\n";
    expect(outline(titles).map((s) => s.title)).toEqual(["C#", "F#", "", "A #b"]);
    expect(replaceSection("## C#\nOld\n", "1", "New")).toEqual({ title: "C#", body: "## C#\n\nNew\n" });
    expect(replaceSection("  ## F# ##\nOld\n", "1", "New")?.body).toBe("  ## F# ##\n\nNew\n");
  });

  it.each([
    ["a longer fence, closed by none shorter", "````md\n```\n# no\n```\n````"],
    ["a fence that text follows", "```\n```js\n# no\n```"],
    ["the other character", "~~~\n```\n# no\n~~~"],
    ["code in one line", "```js``` is code"],
    ["a quoted fence shown in code", "```\n> ```\n# no\n```"],
    ["a quote that ends before its fence", "> ```\n> # no\ntext"],
    ["a fence that opens an item", "- ```\n  # no\n  ```"],
  ])("read fences as they are drawn: %s", (_, code) => {
    const body = `# A\n${code}\n# B\nKept\n`;
    expect(outline(body).map((s) => s.title)).toEqual(["A", "B"]);
    expect(replaceSection(body, "1", "New")?.body).toBe("# A\n\nNew\n\n# B\nKept\n");
    // A task is told from an example by the same rule.
    expect(tickAt(`${code}\n- [ ] one`, code.split("\n").length, true)?.fenced).toBe(false);
  });

  it("are added at the level of the others", () => {
    expect(appendSection("", "Notes", "Hi")).toBe("## Notes\n\nHi\n");
    const body = appendSection(doc, "Open questions", "None.");
    expect(body.endsWith("Duplicate\n\n# Open questions\n\nNone.\n")).toBe(true);
    expect(numbers(body).at(-1)).toBe("4");
    expect(appendSection("Text", "Empty", "")).toBe("Text\n\n## Empty\n");
  });
});
