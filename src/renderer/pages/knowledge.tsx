/** What a project, an epic or a topic knows: its documents and memories, and the chosen one beside them. */
import { ChevronRight, Ellipsis, Search, TriangleAlert } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { GitFlag } from "../../core/agent/git-flags.ts";
import {
  AUTHORS,
  isAgent,
  type KbKind,
  type KbSummary,
  type Level,
  type Owner,
  ownerId,
  shortId,
} from "../../core/model.ts";
import type { KbFound, KbRows } from "../../core/store/kb-page.ts";
import type { Translate } from "../../shared/i18n/index.ts";
import { compactTime } from "../../shared/i18n/time.ts";
import { iconOf } from "../commands/icons.ts";
import { useCommandItem } from "../commands/menu-item.ts";
import { isTyping, useCommands } from "../commands/use-commands.ts";
import { useApp } from "../context.ts";
import { call, useQuery, useRevision } from "../data.ts";
import {
  Button,
  Filter,
  groupKeys,
  Icon,
  IconButton,
  Item,
  ListGroup,
  ListPage,
  NoMatch,
  Page,
  PageHead,
  PageState,
  ReaderPage,
  TextField,
  ToolLine,
  tip,
  UnreadDot,
} from "../design/index.ts";
import { authorName } from "../format.ts";
import { useGroupFolds } from "../group-folds.ts";
import {
  findDuplicates,
  listViews,
  NEW_VIEW,
  openNext,
  reviewMemories,
  scanning,
  setView,
} from "../knowledge/actions.ts";
import { KB_ICONS, refusalOf, rowMenu, useEntryCommands } from "../knowledge/menu.ts";
import {
  type Chip,
  excerptRuns,
  type Filters,
  groupsOf,
  keepListed,
  type Reason,
  type Row,
  reasonsOf,
  reasonText,
  toCheck,
} from "../knowledge/model.ts";
import { documentFromFile } from "../knowledge/new-document.tsx";
import { EntryReader } from "../knowledge/reader.tsx";
import { useChoice } from "../list-keys.ts";
import { usePane } from "../pane.ts";
import { ownerRoute, usePageProject, usePlaces } from "../places.ts";
import { type MenuAction, useMenu } from "../vault/use-menu.tsx";
import { Loaded } from "./loaded.tsx";

/** What Claude Code changed in it is no longer new. */
const markSeen = (id: number) => void call("seen.mark", { kind: "kb", id });

/** An entry in a page of its own. */
export function KbPage({ id }: { id: number }) {
  return (
    <Loaded query={useQuery("kb.reading", { id })} record={{ kind: "kb", id }}>
      {(reading) => (
        <OwnPage key={reading.entry.id} projectId={reading.entry.projectId} updatedAt={reading.entry.updatedAt} id={id}>
          {(commands, leave) => <EntryReader reading={reading} commands={commands} onDeleted={leave} />}
        </OwnPage>
      )}
    </Loaded>
  );
}

interface OwnProps {
  id: number;
  projectId: number;
  updatedAt: number;
  children: (commands: ReturnType<typeof useEntryCommands>, leave: () => void) => React.ReactNode;
}

function OwnPage({ id, projectId, updatedAt, children }: OwnProps) {
  const { go, t } = useApp();
  const places = usePlaces();
  usePageProject(projectId);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a change made while it is read is seen too
  useEffect(() => {
    const mark = () => {
      if (document.hasFocus()) markSeen(id);
    };
    mark();
    window.addEventListener("focus", mark);
    return () => window.removeEventListener("focus", mark);
  }, [id, updatedAt]);
  const show = useCallback(
    (other: number, mode: "edit") => {
      openNext(other, mode);
      go({ page: "kb", id: other });
    },
    [go],
  );
  const commands = useEntryCommands(show);
  const project: Owner = { level: "project", id: projectId };
  const up = () => go({ page: "knowledge", owner: project });
  return (
    <ReaderPage
      crumbs={[
        { label: places.title(project), onOpen: () => go(ownerRoute(project)) },
        { label: t("section.knowledge"), onOpen: up },
      ]}
    >
      {children(commands, up)}
    </ReaderPage>
  );
}

export function KnowledgePage({ owner }: { owner: Owner }) {
  return <Loaded query={useQuery("kb.rows", { owner })}>{(rows) => <Knowledge owner={owner} rows={rows} />}</Loaded>;
}

/** What git says of the entries, once it answered. */
function useGitFlags(owner: Owner, rows: KbRows): Record<number, GitFlag[]> {
  const [flags, setFlags] = useState<Record<number, GitFlag[]>>({});
  const id = ownerId(owner);
  const revision = useRevision();
  const asked = useRef(0);
  const shown = useRef(0);
  // An answer of before the last change is still shown: while Claude Code writes, there would be none.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `id` stands for the owner, and each change asks again
  useEffect(() => {
    const mine = ++asked.current;
    void call("kb.gitFlags", { owner }).then((found) => {
      if (!("ok" in found) || mine < shown.current) return;
      shown.current = mine;
      setFlags(found.ok);
    });
  }, [id, rows, revision]);
  return flags;
}

/** What the words typed find. The last answer stays while the next is on its way. */
function useFound(owner: Owner, query: string): KbFound[] | null {
  const { data } = useQuery("kb.find", { owner, query: query.trim() });
  const last = useRef<KbFound[] | null>(null);
  if (data !== undefined) last.current = data;
  return query.trim() ? last.current : null;
}

/** Rows drawn before "Show all". */
const ROWS = 200;
const LEVELS: Record<Level, "kb.value.project" | "kb.value.epics" | "kb.value.topics"> = {
  project: "kb.value.project",
  epic: "kb.value.epics",
  topic: "kb.value.topics",
};
const KINDS: Record<KbKind, "kb.value.documents" | "kb.value.memories"> = {
  document: "kb.value.documents",
  memory: "kb.value.memories",
};
const CHIPS: Record<Chip, "filter.to_check" | "filter.inactive"> = {
  to_check: "filter.to_check",
  inactive: "filter.inactive",
};

function Knowledge({ owner, rows }: { owner: Owner; rows: KbRows }) {
  const app = useApp();
  const { t, go } = app;
  const places = usePlaces();
  const pane = usePane();
  const key = ownerId(owner);
  const { filters, query, chosen: chosenId, folded } = listViews.use()[key] ?? NEW_VIEW;
  const projectId = places.get(owner)?.place.projectId ?? (owner.level === "project" ? owner.id : 0);
  const git = useGitFlags(owner, rows);
  const found = useFound(owner, query);
  const unread = useQuery("seen.unread", null).data?.kb;
  const busy = scanning.use();
  const item = useCommandItem();
  const [all, setAll] = useState(false);
  const [menu, openMenu] = useMenu();
  const { chip } = filters;

  const reasons = useMemo(
    () => new Map(rows.live.map(({ id }) => [id, reasonsOf([...(rows.flags[id] ?? []), ...(git[id] ?? [])])] as const)),
    [rows, git],
  );
  // Rows already listed stay, checked or not, until the filter is set again.
  const listed = useRef<number[]>([]);
  const entries = useMemo(() => {
    if (chip !== "to_check") {
      listed.current = [];
      return chip === "inactive" ? rows.inactive : rows.live;
    }
    const known = new Map([...rows.live, ...rows.inactive].map((entry) => [entry.id, entry]));
    listed.current = keepListed(
      listed.current,
      toCheck(rows.live, reasons).map(({ id }) => id),
    );
    return listed.current.flatMap((id) => known.get(id) ?? []);
  }, [chip, rows, reasons]);

  const groups = groupsOf(entries, filters, query, found);
  const shown = groups.flatMap((group) => group.rows);
  const listedGroups = groups.map(({ owner, rows }) => ({
    ...{ key: owner ? ownerId(owner) : "", ids: rows.map(({ entry }) => entry.id) },
  }));
  // Under a chip there is one list, without a header.
  const folds = useGroupFolds({
    keys: chip === null ? listedGroups.map((group) => group.key) : [],
    ...{ folded, searching: found !== null, onFold: (folded) => setView(key, { folded }) },
  });
  const openPage = useCallback((id: number) => go({ page: "kb", id }), [go]);
  const choose = useCallback(
    (id: number) => {
      setView(key, { chosen: id });
      if (pane.hasReader()) markSeen(id);
      else openPage(id);
    },
    [key, openPage, pane],
  );
  /**
   * After a merge, in the list when it holds the entry as it is now. The mode is
   * asked for last: a reader that shows the entry already takes it at once.
   */
  const show = useCallback(
    async (id: number, mode: "edit") => {
      const now = await call("kb.rows", { owner });
      const { filters, query } = listViews.get()[key] ?? NEW_VIEW;
      const entry = "ok" in now && now.ok.live.find((one) => one.id === id);
      const under = filters.chip === null || (filters.chip === "to_check" && listed.current.includes(id));
      const inList = entry && under && !query.trim() && groupsOf([entry], filters, "", null).length > 0;
      openNext(id, mode);
      if (!inList) return openPage(id);
      const { folded } = listViews.get()[key] ?? NEW_VIEW;
      setView(key, { folded: folded.filter((group) => group !== ownerId(entry.owner)) });
      choose(id);
    },
    [owner, key, choose, openPage],
  );
  const commands = useEntryCommands(show);
  const setFilters = (change: Partial<Filters>) => {
    setAll(false);
    setView(key, { filters: { ...filters, ...change } });
  };
  const openIn = (id: number, mode: "edit" | "history") => {
    openNext(id, mode);
    choose(id);
  };

  const at = useChoice({
    ids: shown.map(({ entry }) => entry.id),
    groups: chip === null ? folds.stops(listedGroups) : undefined,
    chosenId,
    onChoose: (id) => {
      if (shown.findIndex(({ entry }) => entry.id === id) >= ROWS) setAll(true);
      setView(key, { chosen: id });
      if (pane.hasReader()) markSeen(id);
    },
    onOpen: openPage,
    onMore: () => setAll(true),
  });
  const chosen = shown.find(({ entry }) => entry.id === at)?.entry;
  // A row whose kind changes goes to its place among its like: it stays in sight.
  const was = useRef(chosen);
  useEffect(() => {
    if (was.current?.id === chosen?.id && was.current?.kind !== chosen?.kind) {
      pane.find(".a-list-scroll .a-item[aria-current]")?.scrollIntoView({ block: "nearest" });
    }
    was.current = chosen;
  }, [chosen, pane]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.defaultPrevented || e.ctrlKey || e.metaKey || isTyping(e.target)) return;
      const from = e.target as Element;
      if (from === document.body ? !pane.isFront() : !pane.find(".a-page")?.contains(from)) return;
      if (document.querySelector("dialog[open], .a-menu")) return;
      e.preventDefault();
      pane.find(".a-list-tools input")?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pane]);
  const duplicates = { run: () => void findDuplicates(app, projectId), disabled: busy !== null };
  const review = { run: () => reviewMemories(go, projectId) };
  const inactive = { run: () => setFilters({ chip: "inactive" }), checked: chip === "inactive" };
  useCommands({ "kb.find_duplicates": duplicates, "kb.review": review, "kb.inactive": inactive }, pane.scope);

  const counted = chip === null ? rows.live : shown.map(({ entry }) => entry);
  const documents = counted.filter(({ kind }) => kind === "document").length;
  const crumbs = [
    ...(owner.level === "project"
      ? []
      : [
          {
            label: places.title({ level: "project", id: projectId }),
            to: { level: "project", id: projectId } as Owner,
          },
        ]),
    { label: places.title(owner), to: owner },
  ].map(({ label, to }) => ({ label, onOpen: () => go(ownerRoute(to)) }));
  const head = (
    <PageHead
      crumbs={crumbs}
      meta={`${t("count.documents", { n: documents })}, ${t("count.memories", { n: counted.length - documents })}`}
      title={t("tree.knowledge")}
      actions={
        <IconButton
          icon={Ellipsis}
          label={t("common.more")}
          onClick={(e) =>
            openMenu(e.currentTarget, t("common.more"), [
              {
                label: t("cmd.kb_review"),
                detail: t("cmd.kb_review_hint"),
                icon: iconOf("kb.review"),
                run: review.run,
              },
              {
                label: t("cmd.kb_find_duplicates"),
                detail: t("cmd.kb_find_duplicates_hint"),
                icon: iconOf("kb.find_duplicates"),
                disabled: duplicates.disabled,
                run: duplicates.run,
              },
            ])
          }
        />
      }
    />
  );
  if (rows.live.length === 0 && rows.inactive.length === 0) {
    return (
      <Page head={head}>
        <PageState
          title={t("kb.empty")}
          text={t("kb.empty_body")}
          action={<Button onClick={() => void documentFromFile(app, owner, projectId)}>{t("cmd.kb_from_file")}</Button>}
        />
        {menu}
      </Page>
    );
  }

  /** A value of a filter, in its menu. */
  const values = <V extends string>(
    current: V | null,
    every: "kb.value.all" | "kb.value.all.kind",
    options: { value: V; label: string }[],
    set: (value: V | null) => void,
  ): MenuAction[] => [
    { label: t(every), checked: current === null, run: () => set(null) },
    ...options.map(({ value, label }) => ({ label, checked: current === value, run: () => set(value) })),
  ];
  const filterMenu = (label: string, actions: MenuAction[]) => {
    const button = document.activeElement;
    if (button instanceof HTMLElement) openMenu(button, label, actions);
  };
  const { level, kind, author } = filters;
  /** The agents in use, and those that wrote something here before they were turned off. */
  const wrote = new Set([...rows.live, ...rows.inactive].map((entry) => entry.createdBy));
  const authors = AUTHORS.filter((one) => !isAgent(one) || wrote.has(one) || app.preferences.providers.includes(one));
  const tools = (
    <>
      <TextField
        icon={Search}
        aria-label={t("kb.search")}
        placeholder={t("kb.search")}
        value={query}
        onChange={(e) => {
          setAll(false);
          setView(key, { query: e.target.value });
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") setView(key, { query: "" });
        }}
      />
      <ToolLine>
        {owner.level !== "topic" && (
          <Filter
            label={t("prop.level")}
            value={level ? t(LEVELS[level]) : undefined}
            clearLabel={t("filter.clear")}
            onClear={() => setFilters({ level: null })}
            onOpen={() =>
              filterMenu(
                t("prop.level"),
                values(
                  level,
                  "kb.value.all",
                  (owner.level === "project"
                    ? (["project", "epic", "topic"] as const)
                    : (["epic", "topic"] as const)
                  ).map((value) => ({ value, label: t(LEVELS[value]) })),
                  (value) => setFilters({ level: value }),
                ),
              )
            }
          />
        )}
        <Filter
          label={t("prop.kind")}
          value={kind ? t(KINDS[kind]) : undefined}
          clearLabel={t("filter.clear")}
          onClear={() => setFilters({ kind: null })}
          onOpen={() =>
            filterMenu(
              t("prop.kind"),
              values(
                kind,
                "kb.value.all.kind",
                (["document", "memory"] as const).map((value) => ({ value, label: t(KINDS[value]) })),
                (value) => setFilters({ kind: value }),
              ),
            )
          }
        />
        <Filter
          label={t("filter.author")}
          value={author === "agents" ? t("kb.value.agents") : author ? authorName(t, author) : undefined}
          clearLabel={t("filter.clear")}
          onClear={() => setFilters({ author: null })}
          onOpen={() =>
            filterMenu(
              t("filter.author"),
              values(
                author,
                "kb.value.all",
                authors.map((value) => ({ value, label: authorName(t, value) })),
                (value) => setFilters({ author: value }),
              ),
            )
          }
        />
        {(["to_check", "inactive"] as const).map((value) => {
          const n = value === "inactive" ? rows.inactive.length : [...reasons.values()].filter((r) => r.length).length;
          // What is no longer live has its row at the end of the list.
          return chip === value || (n > 0 && value === "to_check") ? (
            <button
              key={value}
              type="button"
              className="a-chip"
              data-set={chip === value ? "" : undefined}
              aria-pressed={chip === value}
              onClick={() => setFilters({ chip: chip === value ? null : value })}
            >
              {t(CHIPS[value])} <span className="a-num">{n}</span>
            </button>
          ) : null;
        })}
      </ToolLine>
    </>
  );
  const searching = found !== null;
  const typed = query.trim();
  const line = searching
    ? shown.length === 0
      ? t("kb.no_results", { query: typed })
      : t("kb.results", { n: shown.length, query: typed })
    : shown.length > 0
      ? null
      : t(chip === "to_check" ? "kb.to_check_empty" : chip === "inactive" ? "kb.inactive_empty" : "kb.no_match");

  const isUnread = (id: number) => unread?.some((one) => one.id === id) ?? false;
  let left = all ? Number.POSITIVE_INFINITY : ROWS;
  return (
    <>
      <ListPage
        head={head}
        tools={tools}
        detail={chosen && <Chosen key={chosen.id} id={chosen.id} commands={commands} />}
      >
        {line &&
          (shown.length > 0 ? (
            <p className="a-quiet">{line}</p>
          ) : (
            <NoMatch
              clear={query.trim() ? undefined : t("commits.clear_filters")}
              onClear={() => {
                setView(key, { query: "" });
                setFilters({ level: null, kind: null, author: null, chip: null });
              }}
            >
              {line}
            </NoMatch>
          ))}
        {groups.map((group) => {
          const id = group.owner && ownerId(group.owner);
          const open = id === null || folds.isOpen(id);
          const drawn = open ? group.rows.slice(0, Math.max(0, left)) : [];
          left -= open ? group.rows.length : 0;
          return (
            (drawn.length > 0 || !open) && (
              // biome-ignore lint/a11y/noStaticElementInteractions: the keys of its header and its rows
              <section key={id ?? "chip"} onKeyDown={groupKeys}>
                {group.owner && id && (
                  <ListGroup
                    title={places.label(t, group.owner)}
                    count={group.rows.length}
                    fold={folds.header(
                      id,
                      group.rows.some(({ entry }) => isUnread(entry.id)),
                    )}
                  />
                )}
                <div className="a-items r-rows" data-many={all || undefined}>
                  {drawn.map((row) => (
                    <EntryRow
                      key={row.entry.id}
                      row={row}
                      reasons={reasons.get(row.entry.id) ?? []}
                      unread={isUnread(row.entry.id)}
                      selected={row.entry.id === chosen?.id}
                      onOpen={() => choose(row.entry.id)}
                      onMenu={async (anchor) => {
                        const { entry } = row;
                        const options = {
                          ...{ t, item, places, commands, refusal: await refusalOf(entry) },
                          onEdit: () => openIn(entry.id, "edit"),
                          onHistory: () => openIn(entry.id, "history"),
                        };
                        openMenu(
                          anchor,
                          entry.title,
                          rowMenu(options, entry, (how) => go({ page: "kb", id: entry.id }, how)),
                        );
                      }}
                    />
                  ))}
                </div>
              </section>
            )
          );
        })}
        {left < 0 && (
          <Button variant="ghost" onClick={() => setAll(true)}>
            {t("common.show_all_n", { n: shown.length })}
          </Button>
        )}
        {chip === null && !searching && rows.inactive.length > 0 && (
          <Button variant="ghost" icon={ChevronRight} onClick={() => setFilters({ chip: "inactive" })}>
            {t("kb.inactive_row", { n: rows.inactive.length })}
          </Button>
        )}
      </ListPage>
      {menu}
    </>
  );
}

function Chosen({ id, commands }: { id: number; commands: ReturnType<typeof useEntryCommands> }) {
  const { data } = useQuery("kb.reading", { id });
  const pane = usePane();
  const hidden = useCallback(() => !pane.hasReader(), [pane]);
  return data && <EntryReader reading={data} commands={commands} hidden={hidden} />;
}

interface RowProps {
  row: Row;
  reasons: Reason[];
  unread: boolean;
  selected: boolean;
  onOpen(): void;
  onMenu(at: HTMLElement | { x: number; y: number }): void;
}

function EntryRow({ row: { entry, snippet }, reasons, unread, selected, onOpen, onMenu }: RowProps) {
  const { t, preferences } = useApp();
  return (
    <Item
      icon={KB_ICONS[entry.kind]}
      focusKey={shortId("kb", entry.id)}
      text={entry.title}
      detail={snippet === null ? entry.summary : <Excerpt snippet={snippet} />}
      selected={selected}
      onOpen={onOpen}
      onMenu={onMenu}
      end={
        <span className="r-marks">
          <Mark t={t} entry={entry} reasons={reasons} unread={unread} />
          {compactTime(preferences.language, entry.updatedAt)}
        </span>
      }
    />
  );
}

/** One mark: a reason to check says more than that it is new. */
function Mark({ t, entry, reasons, unread }: { t: Translate; entry: KbSummary; reasons: Reason[]; unread: boolean }) {
  if (entry.state === "live" && reasons.length > 0) {
    const why = reasons.map((reason) => reasonText(t, reason)).join("\n");
    return (
      <span role="img" aria-label={why} {...tip(why)}>
        <Icon of={TriangleAlert} />
      </span>
    );
  }
  return unread && <UnreadDot label={t("tree.unread")} />;
}

const Excerpt = ({ snippet }: { snippet: string }) =>
  excerptRuns(snippet).map(({ text, found }, i) =>
    // biome-ignore lint/suspicious/noArrayIndexKey: pieces of one text, in its order
    found ? <mark key={i}>{text}</mark> : <span key={i}>{text}</span>,
  );
