import { expect, test } from "vitest";
import {
  arrange,
  choices,
  type Found,
  fuzzy,
  type Group,
  idleTopic,
  isExact,
  isScattered,
  marked,
  namesLink,
} from "../src/renderer/palette/model.ts";

const score = (query: string, text: string) => fuzzy(query, text)?.score ?? Number.NEGATIVE_INFINITY;
const found = (group: Group, title: string, points = 1): Found<string> => ({
  ...{ group, title, matches: [], score: points, of: title },
});
const titles = (list: Found<unknown>[]) => list.map(({ title }) => title);

test("letters are found in order, whatever their case, and marked", () => {
  expect(fuzzy("term", "Embed the Terminal")?.matches).toEqual([[10, 14]]);
  expect(fuzzy("et", "Embed the terminal")?.matches).toEqual([
    [0, 1],
    [6, 7],
  ]);
  expect(fuzzy("zz", "Embed the terminal")).toBeNull();
  expect(fuzzy("  ", "Anything")).toEqual({ score: 0, matches: [] });
  // An accent stays one letter, at its place.
  expect(fuzzy("été", "Bel ÉTÉ")?.matches).toEqual([[4, 7]]);
  // The lower case of a sigma depends on where it is: here on nothing.
  expect(fuzzy("οσ", "ΛΟΓΟΣ")).not.toBeNull();
  expect(fuzzy("ab", "ba")).toBeNull();
});

test("the text as typed wins, at the start of a word first", () => {
  expect(score("term", "Terminal")).toBeGreaterThan(score("term", "Determine"));
  expect(score("term", "Determine")).toBeGreaterThan(score("term", "The early morning"));
  expect(score("garden", "Garden")).toBeGreaterThan(score("garden", "Garden of Alexandre"));
  // The start of a word later on, rather than the middle of an earlier one.
  expect(fuzzy("in", "Remind in time")?.matches).toEqual([[7, 9]]);
});

test("groups keep their order, except for a title typed whole", () => {
  const all = [found("commands", "Garden"), found("topics", "Garden path", 90), found("projects", "Shed", 5)];
  expect(titles(arrange(all, null, 5, "gar"))).toEqual(["Garden path", "Garden", "Shed"]);
  expect(titles(arrange(all, null, 5, " garden "))).toEqual(["Garden", "Garden path", "Shed"]);
  expect(isExact("", "")).toBe(false);
});

test("a scope keeps its own group, with the recent topics for the topics", () => {
  const all = [found("recent", "a"), found("topics", "b"), found("epics", "c")];
  expect(titles(arrange(all, "topics", 5, ""))).toEqual(["a", "b"]);
  expect(titles(arrange(all, "epics", 5, ""))).toEqual(["c"]);
});

test("a group is cut to its limit, the best first and equals in the order given", () => {
  const all = [found("topics", "a", 1), found("topics", "b", 3), found("topics", "c", 3), found("topics", "d", 2)];
  expect(titles(arrange(all, null, 3, ""))).toEqual(["b", "c", "d"]);
});

test("before anything is typed, recent topics, then all of them once narrowed", () => {
  expect(idleTopic(0, null, 7)).toEqual({ group: "recent", score: -0 });
  expect(idleTopic(2, "topics", 7)).toEqual({ group: "recent", score: -2 });
  expect(idleTopic(-1, null, 7)).toBeNull();
  expect(idleTopic(-1, "topics", 7)).toEqual({ group: "topics", score: 7 });
});

test("the rows of a picker keep their order until something is typed, then titles come before details", () => {
  const rows = [{ title: "Shed", path: "Garden" }, { title: "Alexandre", path: "" }, { title: "Garden tools" }];
  const shown = (query: string) => titles(arrange(choices(rows, query), "choices", 10, query));
  expect(shown("")).toEqual(["Shed", "Alexandre", "Garden tools"]);
  expect(shown("garden")).toEqual(["Garden tools", "Shed"]);
  expect(shown("nothing")).toEqual([]);
});

test("the words the search marks are placed in the text shown", () => {
  expect(marked("a \u0002seed\u0003\n  of \u0002bean\u0003")).toEqual({
    text: "a seed of bean",
    matches: [
      [2, 6],
      [10, 14],
    ],
  });
});

test("a link of a project is found by whole starts of words, one of them its own", () => {
  const is = (query: string) => namesLink(query, "Contoso Sales", "Azure DevOps");
  expect(["azu", "DevOps", "contoso dev", "dev con"].map(is)).toEqual([true, true, true, true]);
  // Letters here and there, or the project alone, leave the first place to the records.
  expect(["ads", "contoso", "ops", "dev fabrikam", " "].map(is)).toEqual([false, false, false, false, false]);
});

test("proposes no command for letters scattered in its words", () => {
  const scattered = (query: string, title: string) => isScattered(query, title, fuzzy(query, title)?.matches ?? []);
  expect(scattered("siret", "Saisir une note")).toBe(true);
  expect(scattered("siret", "Afficher les questions dont la date de réponse est passée")).toBe(true);
  for (const [query, title] of [
    ["note", "Saisir une note"],
    ["nvsuj", "Nouveau sujet"],
    ["exclient", "Exporter pour le client…"],
    ["sn", "Saisir une note"],
  ] as const)
    expect(scattered(query, title)).toBe(false);
});

test("quotes a text without its marks", () => {
  expect(marked("- [x] Rule \u0002SIRET\u0003\n- [ ] **Merge**\n[00:01:01] Alexandre: yes")).toEqual({
    text: "Rule SIRET Merge Alexandre: yes",
    matches: [[5, 10]],
  });
});
