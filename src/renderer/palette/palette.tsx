/**
 * The command palette: topics, epics, projects and commands as one types, then
 * what the full-text search finds. With nothing found, Enter makes a topic.
 */
import {
  ExternalLink,
  File,
  FileText,
  Folder,
  Layers,
  type LucideIcon,
  MessageSquare,
  MessagesSquare,
  StickyNote,
  User,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { flushSync } from "react-dom";
import type { ProjectTree, TopicSummary } from "../../core/model.ts";
import type { SearchHit } from "../../core/store/search.ts";
import type { Key, Translate } from "../../shared/i18n/index.ts";
import { linkHost, type ProjectLink } from "../../shared/project-links.ts";
import type { Route } from "../../shared/route.ts";
import { useKeyNames, useKeys } from "../commands/hints.ts";
import { iconOf } from "../commands/icons.ts";
import { paletteLabel } from "../commands/registry.ts";
import { type Answer, available } from "../commands/use-commands.ts";
import { useApp } from "../context.ts";
import { call, useQuery } from "../data.ts";
import { type PaletteRow, Palette as Screen, StatusGlyph } from "../design/index.ts";
import { type Places, useActiveProject, usePlaces } from "../places.ts";
import { bench } from "../workbench/bench.ts";
import { thenFocusPage } from "../workbench/focus.ts";
import { useNewRecords } from "../workbench/new-records.ts";
import {
  arrange,
  type Found,
  fuzzy,
  type Group,
  idleTopic,
  isScattered,
  marked,
  namesLink,
  type Scope,
} from "./model.ts";
import { closePalette, palette } from "./open.ts";

const ROWS = 10;
const PER_GROUP = 5;
const TYPING_MS = 60;

const LABELS: Record<Exclude<Group, "choices">, Key> = {
  recent: "palette.recent",
  links: "links.title",
  topics: "palette.topics",
  epics: "palette.epics",
  knowledge: "section.knowledge",
  content: "palette.content",
  commands: "palette.commands",
  projects: "palette.projects",
};

interface Target {
  id: string;
  row: Omit<PaletteRow, "id" | "title" | "matches">;
  route?: Route;
  answer?: Answer;
  /** Outside the app. */
  url?: string;
}
type Item = Found<Target>;

/** Mounted once, in the app. */
export function PaletteLayer() {
  const open = palette.use();
  return open && <Open scope={open.scope} from={open.from} />;
}

function Open({ scope: asked, from }: { scope: Scope | null; from: Element | null }) {
  const app = useApp();
  const { t, go } = app;
  const keys = useKeys();
  const keyName = useKeyNames();
  const places = usePlaces();
  const here = useActiveProject();
  const { createTopicHere } = useNewRecords();
  const [scope, setScope] = useState(asked);
  const [query, setQuery] = useState("");
  const typed = query.trim();
  // As they were when it opened: the palette's own keys change nothing of them.
  const [commands] = useState(() => available(from).filter(({ command }) => command.id !== "palette"));

  const records = useMemo(() => recordItems(places, scope, typed), [places, scope, typed]);
  const own = useMemo(() => commandItems(commands, t, keys, typed), [commands, t, keys, typed]);
  const { hits, failed, pending } = useContent(typed, scope, places);
  const outside = useQuery("records.links", null).data;
  const links = useMemo(() => linkItems(outside ?? [], places, here, typed), [outside, places, here, typed]);
  const titles = [...links, ...records, ...own];
  // A record that a title already shows is not shown again for its content.
  const shown = new Set(titles.map(({ of }) => of.route && JSON.stringify(of.route)));
  const content = hits.filter(({ of }) => !of.route || !shown.has(JSON.stringify(of.route)));
  const items = arrange([...titles, ...content], scope, scope ? ROWS : PER_GROUP, typed).slice(0, ROWS);

  const run = (id: string, event: { newTab: boolean }) => {
    const target = items.find(({ of }) => of.id === id)?.of;
    // The focus is back where the command was asked for.
    flushSync(closePalette);
    if (target?.url) void window.acta.openLink(target.url);
    else
      thenFocusPage(() => {
        if (target?.route) go(target.route, event);
        else target?.answer?.handler.run();
      });
  };
  const nothing = typed !== "" && items.length === 0 && !pending;
  return (
    <Screen
      label={t("cmd.search")}
      placeholder={t("titlebar.search")}
      query={query}
      scope={scope ? t(LABELS[scope]) : undefined}
      groups={grouped(items, t)}
      message={
        failed
          ? t("palette.search_failed")
          : nothing
            ? t("palette.none", { query: typed, keys: keyName("Enter") })
            : undefined
      }
      hints={[
        {
          keys: keyName("Enter"),
          label: t(nothing ? "palette.hint.create" : "palette.hint.open", { keys: "" }).trim(),
        },
        ...(nothing ? [] : [{ keys: keyName("Mod+Enter"), label: t("palette.hint.tab", { keys: "" }).trim() }]),
        { keys: keyName("Escape"), label: t("palette.hint.close", { keys: "" }).trim() },
      ]}
      onQuery={setQuery}
      onClearScope={scope ? () => setScope(null) : undefined}
      onNarrow={(id) => {
        const group = items.find(({ of }) => of.id === id)?.group;
        if (group && group !== "choices") setScope(group === "recent" ? "topics" : group);
      }}
      onPick={run}
      onNothing={() => {
        if (!nothing || failed) return;
        flushSync(closePalette);
        void createTopicHere(typed);
      }}
      onClose={closePalette}
    />
  );
}

function grouped(items: Item[], t: Translate) {
  const groups = [...new Set(items.map(({ group }) => group))];
  return groups.map((group) => ({
    label: group === "choices" ? "" : t(LABELS[group]),
    rows: items
      .filter((one) => one.group === group)
      .map(({ title, matches, of }): PaletteRow => ({ ...of.row, id: of.id, title, matches })),
  }));
}

function close(query: string, title: string) {
  const match = fuzzy(query, title);
  return match && isScattered(query, title, match.matches) ? null : match;
}

function recordItems(places: Places, scope: Scope | null, query: string): Item[] {
  const { recent } = bench.get();
  return places.trees.flatMap(({ project, looseTopics, epics }: ProjectTree) => {
    const topic =
      (path: string) =>
      (one: TopicSummary): Item[] => {
        const { id, title, status, updatedAt } = one;
        const of: Target = {
          id: `T-${id}`,
          row: { lead: <StatusGlyph status={status} />, path },
          route: { page: "topic", id },
        };
        if (query === "") {
          const idle = idleTopic(recent.indexOf(id), scope, updatedAt);
          return idle ? [{ ...idle, title, matches: [], of }] : [];
        }
        const match = close(query, title);
        // Between equal matches, the last written first.
        const score = match && match.score * 1_000_000 + (Math.trunc(updatedAt / 1_000) % 1_000_000);
        return match ? [{ group: "topics" as const, title, matches: match.matches, score: score ?? 0, of }] : [];
      };
    const named = (
      group: "projects" | "epics",
      route: Route & { id: number },
      title: string,
      icon: LucideIcon,
      path = "",
    ): Item[] => {
      const match = close(query, title);
      const of: Target = { id: `${group}-${route.id}`, row: { icon, path }, route };
      return match ? [{ group, title, ...match, of }] : [];
    };
    return [
      ...named("projects", { page: "project", id: project.id }, project.title, Folder),
      ...epics.flatMap(({ epic }) =>
        query === "" ? [] : named("epics", { page: "epic", id: epic.id }, epic.title, Layers, project.title),
      ),
      ...looseTopics.flatMap(topic(project.title)),
      ...epics.flatMap(({ epic, topics }) => topics.flatMap(topic(`${project.title} / ${epic.title}`))),
    ];
  });
}

/** Those of the project of the page first: several may have their "Production". */
function linkItems(
  links: (ProjectLink & { projectId: number })[],
  places: Places,
  here: number | null,
  query: string,
): Item[] {
  if (query === "") return [];
  return links.flatMap(({ projectId, name, url }, i): Item[] => {
    const project = places.title({ level: "project", id: projectId });
    if (!namesLink(query, project, name)) return [];
    const match = fuzzy(query, name);
    const row = { icon: ExternalLink, path: `${project} / ${linkHost(url)}` };
    const score = (match?.score ?? 0) + (projectId === here ? 1_000 : 0);
    return [{ group: "links", title: name, matches: match?.matches ?? [], score, of: { id: `link-${i}`, row, url } }];
  });
}

const MOVES_A_VIEW = /^view\.(left|right|bottom|page|split)\./;
/** The commands that apply where the palette was opened. */
function commandItems(commands: Answer[], t: Translate, keys: (id: string) => string, query: string): Item[] {
  return commands.flatMap((answer) => {
    const { command, handler } = answer;
    const title = paletteLabel(command, t, handler);
    const match = close(query, title);
    if (!match) return [];
    const hint = handler.keyless ? "" : keys(command.id);
    const home = command.home === "row" || command.home === "settings" ? "" : t(`menu.${command.home}`);
    const of: Target = {
      id: command.id,
      row: { icon: iconOf(command.id), path: home, ...(hint && { keys: hint }) },
      answer,
    };
    // Where a view goes is rarely what is meant by its name: they would hide "New project…" from "project".
    const score = match.score - (MOVES_A_VIEW.test(command.id) ? 60 : 0);
    return [{ group: "commands" as const, title, matches: match.matches, score, of }];
  });
}

const ICONS: Partial<Record<SearchHit["record"]["kind"], LucideIcon>> = {
  project: Folder,
  epic: Layers,
  entry: MessageSquare,
  note: StickyNote,
  contact: User,
  attachment: File,
  transcript: MessagesSquare,
};

const topicsOf = ({ looseTopics, epics }: ProjectTree) => [...looseTopics, ...epics.flatMap((one) => one.topics)];

async function itemOf(hit: SearchHit, places: Places, rank: number): Promise<Item | null> {
  const { kind, id } = hit.record;
  const { text: excerpt, matches } = marked(hit.snippet);
  const topic = hit.topicId === null ? null : ({ page: "topic", id: hit.topicId } as const);
  const project = hit.projectId === null ? null : hit.projectId;
  let route: Route | null = topic;
  if (kind === "kb" || kind === "transcript") route = { page: kind, id };
  else if (kind === "project" || kind === "epic" || kind === "topic" || kind === "contact") route = { page: kind, id };
  else if (kind === "note") route = topic ?? (project === null ? null : { page: "inbox", id: project });
  else if (kind === "attachment") route = topic ?? (project === null ? null : { page: "project", id: project });
  else if (kind === "question") {
    const question = await call("questions.question", { id });
    route = "ok" in question ? { page: "questions", owner: question.ok.owner } : null;
  }
  if (!route) return null;
  const named = kind !== "entry" && kind !== "note";
  const status = kind === "topic" && places.trees.flatMap(topicsOf).find((one) => one.id === id)?.status;
  // The title says it already: where it is says more.
  const isTitle = hit.title.includes(excerpt.replace(/^…|…$/g, ""));
  const owner = project === null ? "" : places.title({ level: "project", id: project });
  const place = topic ? places.title({ level: "topic", id: topic.id }) : "";
  return {
    group: kind === "kb" ? "knowledge" : "content",
    title: named ? hit.title : excerpt,
    matches: named ? [] : matches,
    score: -rank,
    of: {
      id: `${kind}-${id}`,
      row: {
        ...(status ? { lead: <StatusGlyph status={status} /> } : { icon: ICONS[kind] ?? FileText }),
        path: !named ? place : isTitle ? owner : excerpt,
      },
      route,
    },
  };
}

/** What the store finds by its content, a moment after the last key. */
function useContent(query: string, scope: Scope | null, places: Places) {
  const [state, setState] = useState<{ query: string; hits: Item[]; failed: boolean }>({
    ...{ query: "", hits: [], failed: false },
  });
  const wanted = query !== "" && (scope === null || scope === "content" || scope === "knowledge");
  useEffect(() => {
    if (!wanted) return;
    let stale = false;
    const timer = window.setTimeout(async () => {
      const result = await call("search.search", { text: query });
      const hits =
        "ok" in result
          ? await Promise.all(result.ok.items.slice(0, ROWS * 2).map((hit, i) => itemOf(hit, places, i)))
          : [];
      if (!stale) setState({ query, hits: hits.filter((one) => one !== null), failed: "error" in result });
    }, TYPING_MS);
    return () => {
      stale = true;
      window.clearTimeout(timer);
    };
  }, [query, wanted, places]);
  if (!wanted) return { hits: [], failed: false, pending: false };
  // Until the new ones arrive the old ones stay, so that nothing blinks.
  return { ...state, pending: state.query !== query };
}
