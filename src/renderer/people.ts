/** Contacts as the picker and the pages list them (docs/design/components-contacts.md 5). */
import {
  type Contact,
  type ContactLevel,
  type ContactSummary,
  type ContactUse,
  isVisible,
  type ProjectTree,
  refId,
  sameLevel,
} from "../core/model.ts";
import type { Picked } from "../core/store/people.ts";
import { collapse, personKey } from "../core/text.ts";
import type { Key, Translate } from "../shared/i18n/index.ts";

export const PICKER_ROWS = 8;
const REFUSAL_PLACES = 3;
const TITLE_MAX = 40;

/** "Head of legal, Acme". */
export const details = ({ jobTitle, company }: Contact) => [jobTitle, company].filter(Boolean).join(", ");

const width = ({ projectId, epicId }: ContactLevel) => (epicId !== null ? 0 : projectId !== null ? 1 : 2);

/** 0 the same name, 1 a word starts so, 2 somewhere in it, null nowhere. */
function rank(name: string, typed: string): number | null {
  const key = personKey(name);
  if (key === typed) return 0;
  if (key.startsWith(typed) || key.split(" ").some((word) => word.startsWith(typed))) return 1;
  return key.includes(typed) ? 2 : null;
}

/** The part of the name that was typed, whatever its case and accents. */
export function matchedRange(name: string, typed: string): [number, number] | null {
  const wanted = personKey(typed);
  if (!wanted) return null;
  for (let start = 0; start < name.length; start++) {
    if (/\s/.test(name[start] ?? "")) continue;
    for (let end = start + 1; end <= name.length; end++) {
      const key = personKey(name.slice(start, end));
      if (key === wanted) return [start, end];
      if (key.length > wanted.length) break;
    }
  }
  return null;
}

export interface PeopleGroup {
  level: ContactLevel;
  people: ContactSummary[];
}

/**
 * What the picker lists for a text, from the contacts seen from the record as
 * the store orders them: nearest level first, the best match first in each.
 * `create`: the name a new contact would take.
 */
export function pickerList(visible: ContactSummary[], typed: string): { groups: PeopleGroup[]; create: string | null } {
  const key = personKey(typed);
  const found = visible
    .flatMap((person, order) => {
      const at = key ? rank(person.contact.name, key) : 0;
      return at === null ? [] : [{ person, at, order }];
    })
    .sort((a, b) => width(a.person.contact.level) - width(b.person.contact.level) || a.at - b.at || a.order - b.order)
    .slice(0, PICKER_ROWS);
  const groups: PeopleGroup[] = [];
  for (const { person } of found) {
    const { level } = person.contact;
    const group = groups.at(-1);
    if (group && sameLevel(group.level, level)) group.people.push(person);
    else groups.push({ level, people: [person] });
  }
  return { groups, create: collapse(typed) || null };
}

/** Whom a name typed and left there means: the nearest of that very name, else a new contact. */
export function typedPerson(visible: ContactSummary[], typed: string): Person | null {
  const key = personKey(typed);
  if (!key) return null;
  const [found] = visible
    .map(({ contact }) => contact)
    .filter(({ name }) => personKey(name) === key)
    .toSorted((a, b) => width(a.level) - width(b.level));
  return found ? { id: found.id, name: found.name } : { id: null, name: collapse(typed) };
}

/** The Contacts page: levels in the tree's order, people by name. */
export function pageGroups(
  all: ContactSummary[],
  trees: ProjectTree[],
  only: number | null,
  query: string,
): PeopleGroup[] {
  const key = personKey(query);
  const found = all.filter(
    ({ contact }) =>
      !key || [contact.name, contact.jobTitle, contact.company].some((text) => text && personKey(text).includes(key)),
  );
  return levels(trees.filter(({ project }) => only === null || project.id === only)).flatMap((level) => {
    const people = found
      .filter(({ contact }) => sameLevel(contact.level, level))
      .sort(
        (a, b) => personKey(a.contact.name).localeCompare(personKey(b.contact.name)) || a.contact.id - b.contact.id,
      );
    return people.length > 0 ? [{ level, people }] : [];
  });
}

/** All projects, then each project followed by its epics. */
export const levels = (trees: ProjectTree[]): ContactLevel[] => [
  { projectId: null, epicId: null },
  ...trees.flatMap(({ project, epics }) => [
    { projectId: project.id, epicId: null },
    ...epics.map(({ epic }) => ({ projectId: project.id, epicId: epic.id })),
  ]),
];

/** What names the contact and would no longer see them at `level`: a move there is refused. */
export const outside = (uses: ContactUse[], level: ContactLevel) => uses.filter((use) => !isVisible(level, use.place));

const USE_KEYS: Record<ContactUse["field"], Key> = {
  asked: "question.field.asked",
  report_to: "prop.report_to",
  participant: "contact.use_participant",
};

const shorten = (title: string) =>
  [...title].length > TITLE_MAX
    ? `${[...title]
        .slice(0, TITLE_MAX - 1)
        .join("")
        .trimEnd()}…`
    : title;

/** "Named outside Epic Terminal: T-51 Encrypted backups (Report to). Change those first." */
export function moveRefusal(t: Translate, level: string, uses: ContactUse[]): string {
  const places = uses
    .slice(0, REFUSAL_PLACES)
    .map(({ record, title, field }) =>
      t("contact.move.place", { id: refId(record), title: shorten(title), field: t(USE_KEYS[field]) }),
    );
  if (uses.length > REFUSAL_PLACES) places.push(t("contact.move.more", { n: uses.length - REFUSAL_PLACES }));
  return t("contact.move.refused", { level, places: places.join(", ") });
}

const contains = (outer: ContactLevel, inner: ContactLevel) =>
  outer.projectId === null ||
  (outer.projectId === inner.projectId && (outer.epicId === null || outer.epicId === inner.epicId));

/** Others of the same name that some record could mean instead: one of the two levels sees the other. */
export const sameName = (contact: Contact, all: ContactSummary[]): Contact[] =>
  all
    .map((one) => one.contact)
    .filter(
      (other) =>
        other.id !== contact.id &&
        personKey(other.name) === personKey(contact.name) &&
        (contains(other.level, contact.level) || contains(contact.level, other.level)),
    );

/** A picked person with the name to show. */
export type Person = { id: number; name: string } | { id: null; name: string };
/** Two new ones are told apart by their name. */
export const samePerson = (a: Person, b: Person | null) =>
  b !== null && a.id === b.id && (a.id !== null || a.name === b.name);

export const pickedOf = (person: Person | null): Picked => (person ? (person.id ?? { name: person.name }) : null);
