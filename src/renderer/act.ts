/** Writes from the page: the command, what undoes it, and what is said. */
import type { Api, commands } from "../core/api.ts";
import type { WireError } from "../core/error.ts";
import { type Lift, refId } from "../core/model.ts";
import type { AppContext } from "./context.ts";
import { call } from "./data.ts";
import { saveError } from "./disk-reason.ts";
import { type Change, pushUndo, undoThis } from "./undo.ts";

type Command = keyof typeof commands;
export type ActContext = Pick<AppContext, "t" | "toast">;

interface Said<T> {
  /** What undoes it, once it is known what was written. */
  change?: (written: T) => Change | null;
  /** Said when it is done, with Undo when it can be undone. */
  done?: (written: T) => string | null;
  /** Said in place of the general sentence; null when the caller says it. */
  failed?: (error: WireError) => string | null;
}

export type Written<T> = { ok: T } | { error: WireError };

/** Runs a command of the store. Its failure is always said. */
export async function act<N extends Command>(
  app: ActContext,
  name: N,
  args: Parameters<Api[N]>[1],
  { change, done, failed }: Said<Awaited<ReturnType<Api[N]>>> = {},
): Promise<Written<Awaited<ReturnType<Api[N]>>>> {
  const result = await call(name, args);
  if ("error" in result) {
    const text = failed ? failed(result.error) : saveError(app.t, result.error);
    if (text) app.toast(text, "error");
    return result;
  }
  const kept = change?.(result.ok) ?? null;
  if (kept) pushUndo(kept);
  const text = done?.(result.ok);
  if (text) app.toast(text, kept ? { label: app.t("common.undo"), run: () => undoThis(kept) } : undefined);
  return result;
}

/** What a person reads when a contact was widened for a record to keep seeing them. */
export async function liftText({ t }: ActContext, lifts: Lift[]): Promise<{ done: string; undone: string } | null> {
  const [lift] = lifts;
  if (!lift) return null;
  const contact = await call("people.contact", { id: lift.contactId });
  if ("error" in contact) return null;
  const { name } = contact.ok;
  const record = refId(lift.record);
  if (lift.to.projectId === null) {
    return { done: t("contact.lifted", { name, record }), undone: t("contact.lift_kept", { name }) };
  }
  const project = await call("records.project", { id: lift.to.projectId });
  const title = "ok" in project ? project.ok.title : "";
  return {
    done: t("contact.lifted.project", { name, record, project: title }),
    undone: t("contact.lift_kept.project", { name, project: title }),
  };
}
