/**
 * "New document from file…" (docs/design/components-knowledge.md 5): the
 * document a chosen file gives, in its editor. It is nowhere but in this
 * window until it is saved: no draft, and no trace in the preferences.
 */
import { useEffect, useRef, useState } from "react";
import type { Owner } from "../../core/model.ts";
import { sizeText } from "../../shared/i18n/size.ts";
import type { Route } from "../../shared/route.ts";
import { act } from "../act.ts";
import { type AppContext, useApp } from "../context.ts";
import { call } from "../data.ts";
import { Fact, ReaderPage } from "../design/index.ts";
import { usePlaces } from "../places.ts";
import { created } from "../steps.ts";
import { bench, retireRoute } from "../workbench/bench.ts";
import { focusPage } from "../workbench/focus.ts";
import { Form } from "./editor.tsx";
import type { Draft } from "./model.ts";
import { newDocuments } from "./new-documents.ts";

/** Whose a document made from here is: the record of the page, else the project. */
export async function ownerHere(route: Route | null, projectId: number): Promise<Owner> {
  switch (route?.page) {
    case "project":
    case "epic":
    case "topic":
      return { level: route.page, id: route.id };
    case "questions":
    case "knowledge":
    case "newDocument":
      return route.owner;
    case "kb": {
      const entry = await call("kb.entry", { id: route.id });
      return "ok" in entry ? entry.ok.owner : { level: "project", id: projectId };
    }
    default:
      return { level: "project", id: projectId };
  }
}

/** Asks for the file, then opens what it gives in the tab in front. */
export async function documentFromFile({ t, go, toast, preferences }: AppContext, owner: Owner): Promise<void> {
  const file = await window.acta.files.readDocument();
  if (!file) return;
  const { name } = file;
  if ("refused" in file) {
    const size = file.refused === "too_large" ? sizeText(preferences.language, file.size) : "";
    const texts = {
      not_text: () => t("kb.file_not_text", { name }),
      too_large: () => t("kb.file_too_large", { name, size }),
      unreadable: () => t("attach.read_failed", { name }),
    };
    return toast(texts[file.refused](), "error");
  }
  const { title, body } = file;
  const open = Object.values(bench.get().histories).flatMap((history) => history?.routes ?? []);
  const id = newDocuments.add({ title, summary: "", body, base: 0 }, open);
  go({ page: "newDocument", id, owner });
}

export function NewDocumentPage({ route }: { route: Extract<Route, { page: "newDocument" }> }) {
  const app = useApp();
  const { t } = app;
  const places = usePlaces();
  const { id, owner } = route;
  const [start] = useState<Draft | undefined>(() => newDocuments.get(id));
  const known = places.get(owner)?.place.projectId ?? null;
  // The form outlives its owner: what was typed can still be copied.
  const lastKnown = useRef(known);
  if (known !== null) lastKnown.current = known;
  const projectId = lastKnown.current;
  const leave = (to: Route | null) => {
    newDocuments.delete(id);
    retireRoute(route, to);
    setTimeout(focusPage);
  };
  /** The entry, once it is saved. */
  const saved = useRef<Route | null>(null);
  // Nothing should lead to one that is no more.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once
  useEffect(() => {
    if (!start) leave(null);
  }, []);
  if (!start || projectId === null) return null;
  const save = async (_base: number, text: { title: string; summary: string; body: string }) => {
    const made = await act(
      app,
      "kb.create",
      { owner, kind: "document", ...text, fromFile: true },
      { change: (made) => created(projectId, { kind: "kb", id: made }) },
    );
    if ("error" in made) return "failed" as const;
    saved.current = { page: "kb", id: made.ok };
    return "saved" as const;
  };
  return (
    <ReaderPage>
      <Form
        entry={{ ...EMPTY, kind: "document", projectId }}
        left={start}
        focus="summary"
        facts={<Fact label={t("prop.level")}>{places.title(owner)}</Fact>}
        onSave={save}
        onType={(typed) => typed && newDocuments.set(id, typed)}
        onLate={(said) => newDocuments.set(id, said)}
        onDone={() => {}}
        onClose={() => leave(saved.current)}
      />
    </ReaderPage>
  );
}

const EMPTY = { title: "", summary: "", body: "", rev: 0 };
