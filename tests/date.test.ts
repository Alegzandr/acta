import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as date from "../src/core/date.ts";
import { fold, personKey, stem } from "../src/core/text.ts";
import { parseTyped } from "../src/core/typed-date.ts";

const day = (text: string) => {
  const parsed = date.parseIsoDate(text);
  if (!parsed) throw new Error(`${text} is not a date`);
  return parsed;
};

it("days are strict, from 2000 to 2099", () => {
  for (const good of ["2026-12-15", "2028-02-29", "2000-01-01", "2099-12-31"])
    expect(date.parseIsoDate(good)).toBe(good);
  const bad = ["2026-02-31", "1999-12-31", "2100-01-01", "2026-1-15", "2026/12/15", "26-12-15", "2026-12-15 ", ""];
  for (const text of bad) expect(date.parseIsoDate(text)).toBeNull();
  expect(date.isoDate(2026, 2, 29)).toBeNull();
  expect(date.isoDate(2028, 2, 29)).toBe("2028-02-29");
});

it("due states follow their thresholds", () => {
  const now = day("2026-11-21");
  const at = (n: number, open = true) => date.dueState(date.addDays(now, n), now, open);
  expect(date.dueState(null, now, true)).toEqual({ state: "none" });
  expect(at(-3)).toEqual({ state: "overdue", days: 3 });
  expect(at(0)).toEqual({ state: "today" });
  expect([at(1), at(3)]).toEqual([
    { state: "soon", days: 1 },
    { state: "soon", days: 3 },
  ]);
  expect(at(4)).toEqual({ state: "later", days: 4 });
  // What is closed is never late.
  expect([at(-3, false), at(5, false)]).toEqual([{ state: "closed" }, { state: "closed" }]);
});

describe("in Paris", () => {
  const zone = process.env.TZ;
  beforeAll(() => {
    process.env.TZ = "Europe/Paris";
  });
  afterAll(() => {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  });

  it("days are counted across clock changes", () => {
    // Saturday 23:30, then Monday 00:30: a day later on the clock, two in days.
    const saturday = Date.parse("2026-03-28T22:30:00Z");
    const monday = Date.parse("2026-03-29T22:30:00Z");
    expect([date.dayOf(saturday), date.dayOf(monday)]).toEqual(["2026-03-28", "2026-03-30"]);
    expect(date.daysBetween(date.dayOf(saturday), date.dayOf(monday))).toBe(2);
    expect(date.daysBetween(day("2026-10-24"), day("2026-10-26"))).toBe(2);
  });

  it("a day starts at its first instant", () => {
    for (const text of ["2026-03-28", "2026-03-29", "2026-03-30", "2026-10-25", "2026-10-26"]) {
      const start = date.midnight(day(text));
      expect([date.dayOf(start), date.dayOf(start - 1)]).toEqual([text, date.addDays(day(text), -1)]);
    }
    expect(date.midnight(day("2026-07-01"))).toBe(Date.parse("2026-06-30T22:00:00Z"));
  });
});

describe("typed dates", () => {
  /** A Saturday. */
  const today = day("2026-11-21");
  const typed = (text: string, now = today) => parseTyped(text, now);

  it.each<[string, string]>([
    ["2026-11-21", "today|tod|aujourd'hui|AUJOURD\u2019HUI|auj|21/11|21"],
    ["2026-11-22", "tomorrow|  Tomorrow  |tom|tmr|demain|dimanche"],
    ["2026-11-23", "après-demain|apres-demain|Après-Demain|mon|next week|semaine prochaine"],
    ["2026-11-20", "yesterday|hier"],
    ["2026-11-19", "-2"],
    ["2026-11-24", "+3|3d|3 d|+3 d|in 3d|in 3 days|3j|dans 3 j|dans 3 jours|mar|mardi"],
    ["2026-11-27", "fri|friday|next fri|ven|Ven.|vendredi|vendredi prochain"],
    // Never today itself.
    ["2026-11-28", "sat|samedi|next saturday"],
    ["2026-12-05", "in 2w|in 2 weeks|dans 2 sem|dans 2 semaines"],
    ["2026-12-21", "in 1m|in 1 month|dans 1 mois"],
    ["2026-12-01", "next month|mois prochain"],
    ["2026-11-30", "end of month|eom|fin du mois|30"],
    ["2026-12-15", "15/12|15.12|15.12.|15 dec|15 DEC|15 dec.|dec 15|15 december|15 déc|15 Déc.|15 décembre|15"],
    ["2026-12-15", "15/12/2026|15/12/26|15.12.2026|15 dec 2026|dec 15 2026|15 déc 2026|2026-12-15"],
    ["2026-12-31", "31"],
    ["2027-05-01", "1er mai"],
    ["2027-11-20", "20/11"],
    ["2027-02-15", "15 févr."],
    ["2027-03-15", "15 mar|mar 15|15 mars"],
    ["2027-08-15", "15 août"],
    // The next leap year.
    ["2028-02-29", "29/02"],
    ["2025-04-03", "3/4/2025"],
    ["2099-12-31", "31/12/2099"],
    ["2000-01-01", "1/1/2000"],
  ])("%s is %s", (expected, texts) => {
    for (const text of texts.split("|")) expect([text, typed(text)]).toEqual([text, expected]);
  });

  it("guesses nothing", () => {
    const bad = `31/02|31/02/2027|29/02/2027|30 feb|15/12/1999|1/1/2100|2100-01-01|1999-12-31|15 dec 1999|friday the 13th
      |soon||32|0|15/13|15/12.26|next|in -2 days|dans|+|er|15 dec 2026 x|15 dec 126`;
    for (const text of bad.split("|")) expect([text, typed(text)]).toEqual([text, null]);
    expect(typed("+5", day("2099-12-30"))).toBeNull();
  });

  it("keeps the day of the month when there is one", () => {
    expect(typed("in 1 month", day("2027-01-31"))).toBe("2027-02-28");
    expect(typed("dans 1 mois", day("2028-01-31"))).toBe("2028-02-29");
    expect(typed("-1 month", day("2027-01-15"))).toBe("2026-12-15");
    expect(typed("31", day("2026-04-02"))).toBe("2026-05-31");
  });
});

it("names are the same person whatever their case, accents and spaces", () => {
  expect(personKey("  marie \t DUBOIS ")).toBe(personKey("Marie Dubois"));
  expect(personKey("Hélène Éluard")).toBe("helene eluard");
  expect(personKey("Ångström")).toBe("angstrom");
  // A full-width letter, a ligature.
  expect([personKey("ｍarie"), personKey("ﬁona")]).toEqual(["marie", "fiona"]);
  expect(personKey("Marie")).not.toBe(personKey("Mario"));
});

it("words meet by their stem", () => {
  for (const words of ["configure configured configuration configurée configures", "fichier fichiers"]) {
    expect(new Set(words.split(" ").map((word) => stem(fold(word)))).size).toBe(1);
  }
  for (const word of ["user", "order", "class", "sha256", "key"]) expect(stem(word)).toBe(word);
});
