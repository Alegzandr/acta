import { expect, it } from "vitest";
import type { IsoDate } from "../src/core/date.ts";
import { parseTranscriptFile } from "../src/core/transcript.ts";
import { meetingDay } from "../src/renderer/transcripts/meeting-day.ts";

const today = "2026-12-31" as IsoDate;
const dayOf = (text: string, name = "kickoff.txt") =>
  meetingDay(name, parseTranscriptFile(name, Buffer.from(text)).text, today);

it.each([
  ["Réunion de lancement, 28 décembre 2026", "2026-12-28"],
  ["Lundi 1er déc. 2026 à 10 h", "2026-12-01"],
  ["Kickoff - Dec 28th, 2026", "2026-12-28"],
  ["Kickoff\nDate: 28/12/2026", "2026-12-28"],
  ["Date : 12/28/2026", "2026-12-28"],
  ["Kickoff 2026-12-28 10:00", "2026-12-28"],
  ["Réunion de lancement : 28 décembre 2026", "2026-12-28"],
  ["Réunion du 28/12/2026 : lancement", "2026-12-28"],
  ["Contract of 12 January 2024, follow-up\nDate: 28/12/2026", "2026-12-28"],
  ["Date: 28/12/2026\nPrinted 30/12/2026", "2026-12-28"],
  ["Kickoff\nLieu : Paris\nDate et heure : 28/12/2026 10:00", "2026-12-28"],
  ["Réunion du 28/12/2026\nDate de livraison : 03/11/2026", "2026-12-28"],
  ["Date de la réunion : 28/12/2026\nImprimé le 30/12/2026", "2026-12-28"],
  ["Version 12 board 2026, 28.12.2026", "2026-12-28"],
])("reads the day above the transcript: %s", (head, day) => {
  expect(dayOf(`${head}\n\nAlexandre: Hello.\nMarie: Hi.`)).toBe(day);
});

it("reads it from the name of the file when the text has none", () => {
  const cues = "WEBVTT\n\n00:00:01.000 --> 00:00:03.000\n<v Alexandre>We signed on 3 November 2026.</v>\n";
  for (const name of [
    "Kickoff-20261228_140000-Recording.vtt",
    "2026-12-28 kickoff.vtt",
    "Kickoff_28_décembre_2026.vtt",
  ])
    expect(dayOf(cues, name)).toBe("2026-12-28");
  expect(dayOf(cues, "Offer 2024-01-12 review 2026-12-28.vtt")).toBe("2026-12-28");
  expect(dayOf(cues, "kickoff.vtt")).toBeNull();
  expect(meetingDay(null, "Hello", today)).toBeNull();
});

it("takes no day that someone says, that is to come, or that has no year", () => {
  expect(dayOf("Alexandre: We signed on 3 November 2026.\nMarie: Yes.")).toBeNull();
  for (const who of ["Le Goff", "Karim (Client)", "alexandre", "Speaker 1", "Alexandre (00:05)"])
    expect(dayOf(`${who}: We signed on 3 November 2026.\nMarie: Yes.`)).toBeNull();
  expect(dayOf("Hello, we signed on 3 November 2026.")).toBeNull();
  expect(dayOf("Next meeting: 28 January 2027")).toBeNull();
  expect(dayOf("Kickoff of 28 December")).toBeNull();
  expect(dayOf("Order 20269999, room 31/31/2026")).toBeNull();
});
