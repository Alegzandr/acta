/** Where a note can go, and what became of it (docs/design/screens.md 8.2). */
import { type Note, noteFate, type Owner, type ProjectTree, shortId, topicsOf } from "../../core/model.ts";
import type { FilingPlace } from "../../core/store/filing.ts";
import type { Translate } from "../../shared/i18n/index.ts";

/** What the Inbox shows, kept while the app runs. */
export interface InboxView {
  filter: "open" | "filed";
  chosen: number | null;
  /** Whom the notes listed are to be reported to. */
  person: number | null;
  /** How many pages of notes were asked for. */
  pages: number;
}
export const NEW_INBOX: InboxView = { filter: "open", chosen: null, person: null, pages: 1 };
export const inboxView = (projectId: number) => `inbox.${shortId("project", projectId)}`;

export interface Destination {
  id: string;
  title: string;
  detail: string;
  to: FilingPlace;
}

/** The answer it gives first, then what is new, each epic, each topic, and at last a question for one of them. */
export function destinations(
  t: Translate,
  tree: ProjectTree,
  answers: { id: number; text: string } | null,
): Destination[] {
  const { title: project, id: projectId } = tree.project;
  const topics = topicsOf(tree);
  const inEpic = new Map(tree.epics.map(({ epic }) => [epic.id, `${project} / ${epic.title}`]));
  const above = (epicId: number | null) => (epicId === null ? undefined : inEpic.get(epicId)) ?? project;
  const list: Destination[] = [];
  if (answers) {
    const detail = t("file.as_answer", { id: shortId("question", answers.id) });
    list.push({ id: "answer", title: answers.text, detail, to: { kind: "answer" } });
  }
  list.push(
    { id: "topic", title: t("topic.new"), detail: project, to: { kind: "topic", epicId: null } },
    { id: "epic", title: t("inbox.pick.new_epic"), detail: project, to: { kind: "epic" } },
  );
  for (const { epic } of tree.epics) {
    const detail = t("inbox.pick.in_epic", { path: above(epic.id) });
    list.push({ id: `in E-${epic.id}`, title: epic.title, detail, to: { kind: "topic", epicId: epic.id } });
  }
  for (const { id, title, epicId } of topics) {
    const detail = t("inbox.pick.as_entry", { path: above(epicId) });
    list.push({ id: `entry T-${id}`, title, detail, to: { kind: "entry", topicId: id } });
  }
  const ask = (owner: Owner, title: string, path: string) =>
    list.push({
      ...{ id: `ask ${shortId(owner.level, owner.id)}`, title },
      ...{ detail: t("file.as_question", { path }), to: { kind: "question", owner } },
    });
  ask({ level: "project", id: projectId }, project, project);
  for (const { epic } of tree.epics) ask({ level: "epic", id: epic.id }, epic.title, above(epic.id));
  for (const { id, title, epicId } of topics) ask({ level: "topic", id }, title, `${above(epicId)} / ${title}`);
  return list;
}

/** "Filed as T-42 Embed the terminal", "Asked Q-12", "Dismissed", and where to go to see it. */
export function outcome(
  t: Translate,
  note: Note,
  title: (owner: Owner) => string | undefined,
): { text: string; owner: Owner | null } {
  const fate = noteFate(note);
  switch (fate.kind) {
    case "open":
      return { text: "", owner: null };
    case "dismissed":
      return { text: t("inbox.dismissed"), owner: null };
    case "answered":
      return { text: t("inbox.answered", { id: shortId("question", fate.id) }), owner: null };
    case "asked":
      return { text: t("inbox.asked", { id: shortId("question", fate.id) }), owner: null };
    default: {
      const owner: Owner = { level: fate.kind, id: fate.id };
      const words = [t("inbox.filed_as"), shortId(fate.kind, fate.id), title(owner)];
      return { text: words.filter(Boolean).join(" "), owner };
    }
  }
}

/** Whom the listed notes are to be reported to, with how many, by name. */
export function reportPeople(notes: Note[]): { id: number; name: string; count: number }[] {
  const people = new Map<number, { id: number; name: string; count: number }>();
  for (const { reportTo } of notes) {
    if (!reportTo) continue;
    const one = people.get(reportTo.id) ?? { id: reportTo.id, name: reportTo.name, count: 0 };
    one.count++;
    people.set(one.id, one);
  }
  return [...people.values()].sort((a, b) => a.name.localeCompare(b.name) || a.id - b.id);
}
