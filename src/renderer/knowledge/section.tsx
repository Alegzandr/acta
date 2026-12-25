/** What is known at a topic, an epic or a project, on its page: a document opens, a memory unfolds in place. */
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type KbKind, type KbSummary, type Owner, ownerId } from "../../core/model.ts";
import { compactTime } from "../../shared/i18n/time.ts";
import { useCommandItem } from "../commands/menu-item.ts";
import { useCommands } from "../commands/use-commands.ts";
import { useApp } from "../context.ts";
import { call, useQuery } from "../data.ts";
import { Knowledge, type MenuOpener } from "../design/index.ts";
import { passRowOn } from "../list-keys.ts";
import { usePane } from "../pane.ts";
import { usePlaces } from "../places.ts";
import { useUnfold } from "../record/folds.tsx";
import { useView } from "../record/views.ts";
import { NO_NAME } from "../tree/model.ts";
import { useMenu } from "../vault/use-menu.tsx";
import { openNext } from "./actions.ts";
import { refusalOf, rowMenu, useEntryCommands } from "./menu.ts";
import { kindRefusalText } from "./model.ts";
import { Unfolded } from "./unfolded.tsx";

const ROWS = 6;

interface Props {
  owner: Owner;
  /** Its record is there to be changed: it is not in the trash. */
  live: boolean;
  /** Under the other lines that lead to more. */
  more?: ReactNode;
}

export function KnowledgeSection({ owner, live, more }: Props) {
  const { t, toast, preferences, go } = useApp();
  const pane = usePane();
  const places = usePlaces();
  const at = ownerId(owner);
  const unfold = useUnfold(owner.level);
  const [menu, openMenu] = useMenu();
  const item = useCommandItem();
  // One at a time, and still so when the page comes back.
  const [{ open }, setView] = useView<{ open: number | null }>(`knowledge.${at}`, { open: null });
  const [editing, setEditing] = useState<{ id: number; quiet: boolean } | null>(null);
  const filter = { level: owner.level, documentsFirst: true };
  const own = useQuery("kb.list", { owner, filter }).data;
  const all = useQuery("kb.list", { owner }).data;
  const scope = useQuery("kb.counts", { owner }).data;
  const unread = useQuery("seen.unread", null).data?.kb;

  // What was typed and not saved is marked on its row, and the first comes back with the page.
  const memories = own?.items
    .filter(({ kind }) => kind === "memory")
    .map(({ id }) => id)
    .join(" ");
  const [unsaved, setUnsaved] = useState<number[]>([]);
  const looked = useRef(false);
  const opened = useRef(open);
  opened.current = open;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a draft is left as an editor closes or gives way
  useEffect(() => {
    if (!live || memories === undefined) return;
    let stale = false;
    void call("drafts.entries", { ids: memories.split(" ").filter(Boolean).map(Number) }).then((found) => {
      if (stale || !("ok" in found)) return;
      setUnsaved(found.ok);
      const [first] = found.ok;
      const now = opened.current;
      // Before what was only being read. Its editor opens with it.
      if (!looked.current && first !== undefined && (now === null || !found.ok.includes(now))) setView({ open: first });
      looked.current = true;
    });
    return () => {
      stale = true;
    };
  }, [live, memories, open, editing?.id, setView]);
  // One that is being written stays, whatever Claude Code does with it meanwhile.
  const written = useRef<{ entry: KbSummary; at: number } | null>(null);
  const place = own?.items.findIndex(({ id, kind }) => id === editing?.id && kind === "memory") ?? -1;
  const found = own?.items[place];
  if (!editing) written.current = null;
  else if (found) written.current = { entry: found, at: place };
  else if (written.current?.entry.id !== editing.id) written.current = null;

  const openPage = useCallback((id: number) => go({ page: "kb", id }), [go]);
  const openIn = useCallback(
    (id: number, mode: "edit" | "history") => {
      openNext(id, mode);
      openPage(id);
    },
    [openPage],
  );
  const editHere = useCallback(
    (id: number) => {
      setView({ open: id });
      setEditing({ id, quiet: false });
      // One that came back by itself left the focus where it was.
      requestAnimationFrame(() => pane.find(`[data-entry="${id}"] .cm-content`)?.focus());
    },
    [setView, pane],
  );
  /** After a merge: here when the entry is still one of these, else in its page. */
  const show = async (id: number) => {
    const now = await call("kb.list", { owner, filter });
    if (!("ok" in now && now.ok.items.some((one) => one.id === id && one.kind === "memory"))) return openIn(id, "edit");
    unfold("knowledge");
    editHere(id);
  };
  const commands = useEntryCommands(show);
  const { actions } = commands;
  const edit = ({ id, kind }: KbSummary) => (kind === "memory" ? editHere(id) : openIn(id, "edit"));
  // The menu bar and the palette give the row that had the focus.
  const row = useMemo(
    () =>
      (from: Element | null = document.activeElement): HTMLElement | null => {
        const at = from?.closest<HTMLElement>("[data-entry]") ?? null;
        return at && pane.find(".a-page")?.contains(at) ? at : null;
      },
    [pane],
  );
  const last = useRef<HTMLElement | null>(null);
  const inside = useCallback(
    (from: Element) => {
      last.current = row(from);
      return last.current;
    },
    [row],
  );
  const remove = (entry: KbSummary) => {
    // From under the row, the focus goes with it too.
    row()?.querySelector<HTMLElement>(".a-item")?.focus();
    passRowOn();
    void actions.remove(entry).then((gone) => gone && setEditing((now) => (now?.id === entry.id ? null : now)));
  };

  const rowEntry = () => own?.items.find((one) => one.id === Number((row() ?? last.current)?.dataset.entry));
  const onRow = (run: (entry: KbSummary) => void) => ({
    run: () => {
      const entry = rowEntry();
      if (entry) run(entry);
    },
  });
  const toKind = (kind: KbKind) => ({
    run: async () => {
      const entry = rowEntry();
      if (!entry) return;
      const refusal = await refusalOf(entry);
      if (refusal) toast(kindRefusalText(t, refusal), "error");
      else await actions.setKind(entry, kind);
    },
    get disabled() {
      return (rowEntry()?.kind ?? kind) === kind;
    },
  });
  // With the focus on an entry, the keys are for it.
  useCommands(
    live
      ? {
          "kb.edit": onRow(edit),
          "kb.history": onRow(({ id }) => openIn(id, "history")),
          "kb.verify": onRow((entry) => void actions.verify(entry)),
          "kb.move": onRow((entry) => commands.moveTo(entry)),
          "kb.delete": onRow(remove),
          ...NO_NAME,
          "kb.to_memory": toKind("memory"),
          "kb.to_document": toKind("document"),
        }
      : {},
    inside,
  );

  // Of a record in the trash nothing is known: that it has none would be wrong.
  if (!own || !all || !scope) return live ? <Knowledge items={[]} onOpen={() => {}} /> : null;
  const inherited = scope.documents + scope.memories - own.total;
  const below = all.total - own.total;
  const above = places.get(owner)?.place;
  const fromProject = {
    n: inherited,
    name: above ? places.title({ level: "project", id: above.projectId }) : "",
  };
  const lines = [
    own.total > ROWS && t("common.show_all_n", { n: own.total }),
    below > 0 && t(owner.level === "project" ? "kb.more_project" : "kb.more_epic", { n: below }),
    inherited > 0 &&
      // An epic's own page, or a topic in no epic: only the project is above.
      (owner.level === "topic" && above?.epicId != null
        ? t("kb.more_inherited", { n: inherited })
        : t("kb.more_inherited.project", fromProject)),
  ].filter((line) => line !== false);

  const fold = () => {
    setView({ open: null });
    setEditing(null);
  };
  const onMenu = async (id: string, at: Parameters<MenuOpener>[0]) => {
    const entry = own.items.find((one) => one.id === Number(id));
    if (!entry) return;
    const options = {
      ...{ t, item, places, commands, refusal: await refusalOf(entry) },
      onEdit: () => edit(entry),
      onHistory: () => openIn(entry.id, "history"),
    };
    const lines = rowMenu(options, entry, (how) => go({ page: "kb", id: entry.id }, how));
    // Its neighbour takes the focus of the row that goes.
    openMenu(
      at,
      entry.title,
      lines.map((one) => (one !== "line" && one.danger ? { ...one, run: () => remove(entry) } : one)),
    );
  };
  const unfolded = ({ id }: KbSummary) => (
    <Unfolded
      key={id}
      id={id}
      live={live}
      commands={commands}
      editing={editing?.id === id ? editing : null}
      onEdit={(on) => setEditing(on && { id, ...on })}
      onHistory={() => openIn(id, "history")}
      onOpen={openPage}
      onDelete={() => {
        const entry = own.items.find((one) => one.id === id);
        if (entry) remove(entry);
      }}
    />
  );
  const kept = written.current;
  const listed = kept
    ? own.items.filter(({ id }) => id !== kept.entry.id).toSpliced(kept.at, 0, kept.entry)
    : own.items;
  return (
    <>
      <Knowledge
        // The one being read stays while others are written.
        items={listed
          .filter(({ id }, i) => i < ROWS || id === open)
          .map((entry) => ({
            ...{ id: String(entry.id), kind: entry.kind, title: entry.title },
            summary: unsaved.includes(entry.id) ? t("kb.unsaved") : entry.summary,
            updated: compactTime(preferences.language, entry.updatedAt),
            unread: unread?.some(({ id }) => id === entry.id) ?? false,
            ...(entry.id === open && entry.kind === "memory" && { open: unfolded(entry) }),
          }))}
        count={own.total}
        more={
          (lines.length > 0 || more) && (
            <>
              {lines.map((line) => (
                <button
                  key={line}
                  type="button"
                  className="a-fold-row"
                  onClick={() => go({ page: "knowledge", owner })}
                >
                  {line}
                </button>
              ))}
              {more}
            </>
          )
        }
        onOpen={(id) => {
          const entry = listed.find((one) => one.id === Number(id));
          if (entry?.kind !== "memory") return openPage(Number(id));
          if (entry.id === open) return fold();
          setEditing(null);
          setView({ open: entry.id });
        }}
        {...(live && { onMenu: (id, at) => void onMenu(id, at) })}
      />
      {menu}
    </>
  );
}
