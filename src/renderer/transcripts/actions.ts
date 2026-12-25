/** What a person does to a transcript, each with what undoes it. */
import type { IsoDate } from "../../core/date.ts";
import type { Transcript } from "../../core/model.ts";
import type { TranscriptPatch } from "../../core/store/transcripts.ts";
import { defaultAgent, promptFor } from "../../shared/providers.ts";
import { act } from "../act.ts";
import type { AppContext } from "../context.ts";
import { call } from "../data.ts";
import { saveError } from "../disk-reason.ts";
import { type Person, pickedOf } from "../people.ts";
import { deleted, processedCleared, transcriptChange } from "../steps.ts";
import { pushUndo } from "../undo.ts";
import { processCommand } from "./model.ts";

const idsOf = ({ participants }: Transcript) => participants.map(({ id }) => id);

async function edit(app: AppContext, before: Transcript, patch: TranscriptPatch, gone = false): Promise<boolean> {
  const input = { id: before.id, patch };
  const result = await act(app, "transcripts.edit", input, {
    failed: (error) => (gone && error.code === "not_found" ? null : saveError(app.t, error)),
  });
  if (!("ok" in result)) return false;
  // As it was stored: a title loses its double spaces.
  const after = await call("transcripts.transcript", { id: before.id });
  if ("ok" in after) pushUndo(transcriptChange(before, { ...patch, ...(patch.title && { title: after.ok.title }) }));
  return true;
}

/** `gone`: its field went away. With a transcript deleted meanwhile, there is nothing to say. */
export const rename = (app: AppContext, before: Transcript, title: string, gone: boolean) =>
  edit(app, before, { title }, gone);

export const setDay = (app: AppContext, before: Transcript, metOn: IsoDate | null) => edit(app, before, { metOn });

export const takeOff = (app: AppContext, before: Transcript, contactId: number) =>
  edit(app, before, { participants: idsOf(before).filter((id) => id !== contactId) });

export function addPerson(app: AppContext, before: Transcript, person: Person): void {
  const picked = pickedOf(person);
  if (picked === null) return;
  void act(
    app,
    "transcripts.addPerson",
    { id: before.id, person: picked },
    {
      change: (named) =>
        named ? transcriptChange(before, { participants: [...idsOf(before), named.contactId] }, named.made) : null,
      failed: (error) =>
        error.code === "out_of_scope" || error.code === "not_found"
          ? app.t("contact.out_of_scope", { name: person.name })
          : saveError(app.t, error),
    },
  );
}

export function markNotProcessed(app: AppContext, transcript: Transcript): void {
  const { id, processedAt, processedBy } = transcript;
  if (processedAt === null || processedBy === null) return;
  const mark = { ...transcript, processedAt, processedBy };
  void act(app, "transcripts.clearProcessed", { id }, { change: () => processedCleared(mark) });
}

export function remove(app: AppContext, { id, projectId }: Transcript, leave: () => void): void {
  const record = { kind: "transcript", id } as const;
  void act(app, "trash.delete", record, {
    change: () => deleted(projectId, record),
    done: () => app.t("transcript.deleted"),
  }).then((result) => {
    if ("ok" in result) leave();
  });
}

export function copyCommand({ t, toast, preferences }: AppContext, id: number): void {
  void window.acta
    .copyText(promptFor(defaultAgent(preferences.providers), processCommand(id)))
    .then(() => toast(t("common.copied")));
}
