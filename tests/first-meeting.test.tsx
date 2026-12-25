// @vitest-environment jsdom
/** A meeting in a project that has nothing else yet: its day is read, and the page says what to do of it. */
import { act } from "react";
import { expect, test, vi } from "vitest";
import * as records from "../src/core/store/records.ts";
import * as transcripts from "../src/core/store/transcripts.ts";
import { button, click, world } from "./page.tsx";

function Hook({ use }: { use: () => unknown }) {
  use();
  return null;
}

test("proposes the day it finds in the file", async () => {
  const { store, draw, settle, calls } = await world();
  const id = records.createProject(store, { title: "Meridel" }, "human");
  const file = new File(["Kickoff, 3 November 2025\n\nAlexandre: Hello."], "kickoff.txt");
  const { AddTranscriptLayer } = await import("../src/renderer/transcripts/add.tsx");
  const { adding } = await import("../src/renderer/transcripts/open.ts");
  await draw(<AddTranscriptLayer />);
  await act(async () => adding.set({ owner: { level: "project", id }, file }));
  await vi.waitFor(async () => {
    await settle();
    expect(document.body.textContent).toContain("3 Nov 2025");
  });
  await click(button("Add"));
  await settle();
  expect(calls.find(({ name }) => name === "transcripts.import")?.args).toMatchObject({ metOn: "2025-11-03" });
});

test("a meeting to process is a first step, done once it is processed", async () => {
  const { store, draw, app, settle } = await world();
  const [none, waiting, done] = ["Empty", "Meridel", "Norwen"].map((title) =>
    records.createProject(store, { title }, "human"),
  ) as [number, number, number];
  const meeting = (projectId: number, title: string) =>
    transcripts.addTranscript(
      store,
      { owner: { level: "project", id: projectId }, title, participants: [], text: "Alexandre: Hello." },
      "human",
    );
  const kickoff = meeting(waiting, "Kickoff");
  transcripts.markProcessed(store, { id: meeting(waiting, "Steering"), outputs: [] }, "claude");
  transcripts.markProcessed(store, { id: meeting(done, "Steering"), outputs: [] }, "claude");
  const { useStartSteps } = await import("../src/renderer/pages/start-steps.ts");
  let steps: ReturnType<typeof useStartSteps> = [];
  const stepOf = async (id: number) => {
    await draw(<Hook key={id} use={() => (steps = useStartSteps(undefined, { level: "project", id }, `P-${id}`))} />);
    await settle();
    return steps.find((one) => one.id === "transcript");
  };
  expect(await stepOf(none)).toBeUndefined();
  expect(await stepOf(done)).toMatchObject({ done: true });
  const step = await stepOf(waiting);
  expect(step).toMatchObject({ title: "Process the meeting “Kickoff”", done: false });
  const go = vi.spyOn(app, "go");
  step?.onOpen?.();
  expect(go).toHaveBeenCalledWith({ page: "transcript", id: kickoff });
});
