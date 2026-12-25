/** The trash: what was deleted, by day, to bring back or to delete for good. The human's only. */
import { type MouseEvent, useEffect, useMemo, useRef, useState } from "react";
import { refId, type TrashItem, type TrashRef } from "../../core/model.ts";
import type { PurgePreview } from "../../core/store/purge.ts";
import type { TrashDetail } from "../../core/store/trash-details.ts";
import { dayTitle } from "../../shared/i18n/time.ts";
import { act, liftText } from "../act.ts";
import { useCommandItem } from "../commands/menu-item.ts";
import { runCommand, useCommands } from "../commands/use-commands.ts";
import { useApp } from "../context.ts";
import { call, usePaged, useQuery } from "../data.ts";
import {
  Button,
  Dialog,
  DialogForm,
  Fact,
  Item,
  ListGroup,
  ListPage,
  type MenuOpener,
  Notice,
  Page,
  PageHead,
  PageState,
  Reader,
  ToolLine,
  tip,
} from "../design/index.ts";
import { authorInline } from "../format.ts";
import { countsText, restoredImportText } from "../imports/model.ts";
import { openImport, wantedInTrash } from "../imports/state.ts";
import { usePane } from "../pane.ts";
import { usePlaces } from "../places.ts";
import { RECORD_ICONS } from "../record/icons.ts";
import { useSlow } from "../repo/frame.tsx";
import {
  confirmLines,
  confirmTitle,
  contentText,
  deletable,
  firstLine,
  heldBack,
  importHolds,
  isRecord,
  leavesText,
  restoredChange,
  restoredText,
  selectable,
  titleOf,
} from "../trash/model.ts";
import { click, extendTo, NOTHING, retain, step, toggle } from "../trash/selection.ts";
import { useMenu } from "../vault/use-menu.tsx";
import { Loaded } from "./loaded.tsx";

/** Rows asked for together, and drawn before "Show all". */
const PAGE = 200;

export function TrashPage() {
  const [pages, setPages] = useState(1);
  return (
    <Loaded query={usePaged("trash.list", { limit: PAGE }, pages)}>
      {({ items, total }) => <Trash items={items} total={total} onAll={() => setPages(Math.ceil(total / PAGE))} />}
    </Loaded>
  );
}

const NO_DETAILS: Record<string, TrashDetail> = {};

function Trash({ items, total, onAll }: { items: TrashItem[]; total: number; onAll: () => void }) {
  const app = useApp();
  const { t, preferences } = app;
  const { language } = preferences;
  const places = usePlaces();
  const pane = usePane();
  const details =
    useQuery("trash.details", { records: items.map(({ record }) => record).filter(isRecord) }).data ?? NO_DETAILS;
  const [held, setHeld] = useState(NOTHING);
  const item = useCommandItem();
  const [menu, openMenu] = useMenu();
  const [asked, setAsked] = useState<{ goes: PurgePreview; all: boolean } | null>(null);

  const rows = useMemo(() => items.filter(selectable).map(({ record }) => refId(record)), [items]);
  const selection = retain(held, rows);
  const { chosen } = selection;
  const chosenItems = items.filter(({ record }) => chosen.includes(refId(record)));
  const why = (item: TrashItem) =>
    heldBack(t, item, { items, chosen: [...chosen, refId(item.record)], detail: details[refId(item.record)] });
  // An import may wait for git and for the settings of its folder.
  const [restoring, setRestoring] = useState(false);
  const slow = useSlow(restoring);
  const canRestore = !restoring && chosenItems.some((item) => why(item) === null);
  const holds = importHolds(t, chosenItems, chosen);
  const canDelete = !restoring && holds === null && chosenItems.some(deletable);
  const canEmpty = !restoring && (total > items.length || items.some(deletable));
  const only = chosenItems.length === 1 ? chosenItems[0] : undefined;

  const restore = async () => {
    if (!canRestore) return;
    const records = chosenItems.map(({ record }) => record);
    setRestoring(true);
    const result = await act(
      app,
      "trash.restoreRows",
      { records },
      {
        // An import comes back whole, and goes again only by its own undo.
        change: ({ restored }) => restoredChange(restored),
        done: (all) => restoredText(t, all, records) || null,
      },
    );
    setRestoring(false);
    if ("ok" in result) {
      for (const { record, why: refused } of result.ok.refused) {
        const item = refused === "rebound" && chosenItems.find((one) => refId(one.record) === refId(record));
        const text = item && why(item);
        if (text) app.toast(text);
      }
      for (const back of result.ok.imports) {
        const text = restoredImportText(t, back, (id) => places.get({ level: "project", id })?.title);
        const show = { label: t("imports.show"), run: () => openImport(app, back.importId) };
        if (text) app.toast(text, show);
      }
    }
    const lifted = "ok" in result ? await liftText(app, result.ok.lifts) : null;
    if (lifted) app.toast(lifted.done);
  };

  /** Asks first, with what the store says would go. */
  const ask = async (all: boolean) => {
    if (!(all ? canEmpty : canDelete)) return;
    const goes = await call("trash.purgePreview", all ? {} : { records: chosenItems.map(({ record }) => record) });
    if ("error" in goes) app.toast(t("trash.delete_failed"), "error");
    else if (goes.ok.chosen.length > 0) setAsked({ goes: goes.ok, all });
  };
  const purge = (records: TrashRef[]) => {
    setAsked(null);
    // The rows go: that is what says it is done.
    void act(app, "trash.purge", { records }, { failed: () => t("trash.delete_failed") });
  };

  useCommands({
    "trash.restore": { run: () => void restore(), disabled: !canRestore },
    "trash.delete": { run: () => void ask(false), disabled: !canDelete },
    "trash.empty": { run: () => void ask(true), disabled: !canEmpty },
    "trash.select_all": { run: () => setHeld({ ...selection, chosen: rows }), disabled: rows.length === 0 },
  });

  // From an undone import: its row, once the list has it.
  const wanted = wantedInTrash.use();
  useEffect(() => {
    if (wanted === null) return;
    if (rows.includes(wanted)) {
      setHeld(click(wanted));
      setTimeout(() => {
        const row = pane.find<HTMLElement>(`[data-focus="${wanted}"]`);
        row?.focus();
        row?.scrollIntoView({ block: "nearest" });
      });
    } else if (total > items.length) return onAll();
    wantedInTrash.set(null);
  }, [wanted, rows, total, items.length, onAll, pane]);

  const list = useRef<HTMLDivElement>(null);
  const focusRow = (key: string | null) => {
    const row = key && list.current?.querySelector<HTMLElement>(`[data-focus="${key}"]`);
    if (row) row.focus();
  };
  // Before the rows' own keys: here Enter restores.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const from = e.target instanceof Element ? e.target : null;
      const inside = from === document.body ? pane.isFront() : list.current?.contains(from) && !from?.closest("button");
      if (!inside || e.defaultPrevented || e.altKey || document.querySelector("dialog[open], .a-menu")) return;
      const mac = app.info.platform === "darwin";
      const mod = mac ? e.metaKey : e.ctrlKey;
      const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      if (mod) {
        if (key === "a" && !e.shiftKey) setHeld({ ...selection, chosen: rows });
        else if (key === "Backspace" && mac) void ask(false);
        else return;
      } else if (e.ctrlKey || e.metaKey) return;
      else if (key === "ArrowDown" || key === "ArrowUp") {
        const next = step(selection, rows, key === "ArrowDown" ? 1 : -1, e.shiftKey);
        setHeld(next);
        focusRow(next.cursor);
      } else if (e.shiftKey) return;
      else if (key === " ") {
        if (selection.cursor) setHeld(toggle(selection, selection.cursor));
      } else if (key === "Escape" && chosen.length > 0) setHeld({ ...selection, chosen: [], anchor: null });
      else if (key === "Enter" || key === "r") void restore();
      else if (key === "Delete") void ask(false);
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });

  const place = ({ record, projectId, import: of }: TrashItem): string => {
    if (of) return [of.projectTitle, countsText(t, of.counts)].filter(Boolean).join(", ");
    const { content, owner } = details[refId(record)] ?? {};
    const project = projectId === null ? null : places.get({ level: "project", id: projectId })?.title;
    if (content) return contentText(t, content);
    const kind =
      record.kind === "transcript"
        ? t("trash.kind_transcript")
        : record.kind === "vaultEntry"
          ? t("trash.kind_vault")
          : null;
    return [kind, project, owner].filter(Boolean).join(", ");
  };
  const by = (item: TrashItem) => t("trash.by", { author: authorInline(t, item.deletedBy) });
  /** Alone, a chosen row says why it stays above the list. */
  const left = (item: TrashItem): string => {
    const key = refId(item.record);
    const says = details[key]?.mergedInto !== undefined || (chosen.length > 1 && chosen.includes(key));
    return (says ? why(item) : null) ?? leavesText(t, item.leaves);
  };

  const head = (
    <PageHead
      title={t("tree.trash")}
      meta={t("trash.hint")}
      actions={
        <Button variant="ghost" disabled={!canEmpty} onClick={() => void ask(true)}>
          {t("trash.empty_all")}
        </Button>
      }
    />
  );
  if (total === 0) {
    return (
      <Page head={head}>
        <PageState title={t("trash.empty")} />
      </Page>
    );
  }

  const buttons = (
    <>
      <Button variant="primary" disabled={!canRestore} onClick={() => void restore()}>
        {t("common.restore")}
      </Button>
      <Button variant="ghost" disabled={!canDelete} onClick={() => void ask(false)}>
        {t("trash.delete_selected")}
      </Button>
    </>
  );
  const kept = only?.leaves.kind === "holdsLive" ? t("trash.kept_live_tip") : null;
  const reason = [only && (why(only) ?? kept), holds].filter(Boolean).join(" ") || null;
  const days = Map.groupBy(items, ({ deletedAt }) => dayTitle(language, deletedAt));
  /** Shift and Ctrl of the press that chooses a row. */
  const choose = (e: MouseEvent<HTMLElement>) => {
    const row = e.target instanceof Element ? e.target.closest<HTMLElement>("[data-focus]") : null;
    const key = row?.dataset.focus;
    if (!key || !rows.includes(key)) return;
    const mod = app.info.platform === "darwin" ? e.metaKey : e.ctrlKey;
    setHeld(e.shiftKey ? extendTo(selection, rows, key) : mod ? toggle(selection, key) : click(key));
  };
  /** For all that is chosen when the row is one of them, else for the row, which is then the one chosen. */
  const rowMenu = (row: TrashItem, at: Parameters<MenuOpener>[0]) => {
    const key = refId(row.record);
    const among = chosen.includes(key);
    if (!among) setHeld(click(key));
    const back = heldBack(t, row, { items, chosen: [key], detail: details[key] }) === null;
    openMenu(at, firstLine(row.label), [
      item("trash.restore", {
        run: () => runCommand("trash.restore", null),
        disabled: among ? !canRestore : !back,
        label: t("common.restore"),
      }),
      "line",
      item("trash.delete", {
        run: () => runCommand("trash.delete", null),
        disabled: among ? !canDelete : !deletable(row),
        label: t("trash.delete_selected"),
      }),
    ]);
  };
  return (
    <>
      {menu}
      <ListPage
        head={head}
        tools={
          <ToolLine end={buttons}>
            <span className="a-quiet a-num">
              {slow
                ? t("imports.restoring")
                : [chosen.length > 0 && t("trash.selected", { n: chosen.length }), reason].filter(Boolean).join(". ")}
            </span>
          </ToolLine>
        }
        detail={
          only ? (
            <Reader
              title={titleOf(t, only)}
              facts={
                <>
                  <Fact icon={RECORD_ICONS[only.record.kind]}>{refId(only.record)}</Fact>
                  {place(only) && <Fact>{place(only)}</Fact>}
                  <Fact>{by(only)}</Fact>
                  <Fact>{leavesText(t, only.leaves)}</Fact>
                </>
              }
              notice={reason && <Notice>{reason}</Notice>}
            >
              {(only.import || only.label.trim() !== firstLine(only.label)) && <p className="a-prose">{only.label}</p>}
            </Reader>
          ) : (
            <PageState title={t("trash.selected", { n: chosen.length })} />
          )
        }
      >
        {/* biome-ignore lint/a11y/useKeyWithClickEvents: the keys are above */}
        {/* biome-ignore lint/a11y/noStaticElementInteractions: the rows are what is pressed */}
        <div ref={list} onClick={choose}>
          {[...days].map(([day, group]) => (
            <section key={day}>
              <ListGroup title={day} count={group.length} />
              <div className="a-items r-rows" data-many={rows.length > PAGE || undefined}>
                {group.map((item) => {
                  const key = refId(item.record);
                  const text = left(item);
                  return (
                    <Item
                      key={key}
                      focusKey={key}
                      icon={RECORD_ICONS[item.record.kind]}
                      text={titleOf(t, item)}
                      detail={[item.import && item.label, place(item), by(item)].filter(Boolean).join(", ")}
                      end={<span {...tip(selectable(item) ? text : t("trash.kept_tip"))}>{text}</span>}
                      selected={chosen.includes(key)}
                      onOpen={() => {}}
                      onMenu={selectable(item) ? (at) => rowMenu(item, at) : undefined}
                    />
                  );
                })}
              </div>
            </section>
          ))}
        </div>
        {total > items.length && (
          <Button variant="ghost" onClick={onAll}>
            {t("common.show_all_n", { n: total })}
          </Button>
        )}
      </ListPage>
      {asked && (
        <Dialog label={confirmTitle(t, asked.goes.chosen.length, asked.all)} onClose={() => setAsked(null)}>
          <DialogForm
            title={confirmTitle(t, asked.goes.chosen.length, asked.all)}
            onSubmit={() => purge(asked.goes.chosen)}
            actions={
              <>
                <Button onClick={() => setAsked(null)} data-autofocus>
                  {t("common.cancel")}
                </Button>
                <Button type="submit" variant="danger">
                  {t("trash.confirm_delete")}
                </Button>
              </>
            }
          >
            {confirmLines(t, asked.goes, asked.all).map((line) => (
              <p key={line} className="a-dialog-text">
                {line}
              </p>
            ))}
          </DialogForm>
        </Dialog>
      )}
    </>
  );
}
