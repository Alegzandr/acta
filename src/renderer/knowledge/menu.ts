/** What can be done with an entry, from its row, its page and the keys. */
import { ArrowUp, CornerUpRight, FileText, Folder, Layers, type LucideIcon, Pin } from "lucide-react";
import { useMemo } from "react";
import type { KbKind, KbKindRefusal, KbSummary, Level, Owner } from "../../core/model.ts";
import { iconOf } from "../commands/icons.ts";
import type { CommandItem } from "../commands/menu-item.ts";
import type { AppContext } from "../context.ts";
import { useApp } from "../context.ts";
import { call } from "../data.ts";
import { pick } from "../pick.tsx";
import { type Places, usePlaces } from "../places.ts";
import type { MenuAction } from "../vault/use-menu.tsx";
import { type Entry, KbActions } from "./actions.ts";
import { kindRefusalText, moveTargets, otherKind, sharesScope } from "./model.ts";

export const KB_ICONS: Record<KbKind, LucideIcon> = { document: FileText, memory: Pin };
const LEVEL_ICONS: Record<Level, LucideIcon> = { project: Folder, epic: Layers, topic: CornerUpRight };

export interface EntryCommands {
  actions: KbActions;
  moveTo(entry: Entry): void;
  mergeInto(entry: Entry): void;
  /** `survivor` opens in its editor: the two texts now follow each other in it. */
  merge(entry: Entry, survivor: number, other: number): Promise<void>;
}

async function mergeable(places: Places, { id, owner }: Entry, projectId: number): Promise<KbSummary[]> {
  const rows = await call("kb.rows", { owner: { level: "project", id: projectId } });
  if ("error" in rows) return [];
  const epicOf = (topic: number) => places.get({ level: "topic", id: topic })?.place.epicId ?? null;
  return rows.ok.live.filter(
    (other) => other.kind === "memory" && other.id !== id && sharesScope(owner, other.owner, epicOf),
  );
}

/** `show` opens an entry where the page shows it, in this mode. */
export function useEntryCommands(show: (id: number, mode: "edit") => void): EntryCommands {
  const app = useApp();
  const places = usePlaces();
  const { t, toast } = app;
  return useMemo(() => {
    const actions = new KbActions({ t, toast }, places);
    const merge = async (entry: Entry, survivor: number, other: number) => {
      if (!(await actions.merge(entry, survivor, other))) return;
      show(survivor, "edit");
    };
    return {
      actions,
      merge,
      moveTo(entry) {
        const tree = places.tree(actions.projectOf(entry));
        if (!tree) return;
        const targets = moveTargets(tree, entry.owner);
        pick({
          label: t("kb.move_to"),
          rows: targets.map(({ owner, title, path }, i) => ({
            ...{ id: String(i), icon: LEVEL_ICONS[owner.level], title, path },
          })),
          onPick(at) {
            const target = targets[Number(at)];
            if (target) actions.move(entry, target.owner);
          },
        });
      },
      async mergeInto(entry) {
        const others = await mergeable(places, entry, actions.projectOf(entry));
        pick({
          label: t("kb.merge_into"),
          rows: others.map(({ id, title, summary }) => ({ id: String(id), icon: Pin, title, path: summary })),
          message: t("kb.empty"),
          onPick: (survivor) => void merge(entry, Number(survivor), entry.id),
        });
      },
    };
  }, [t, toast, places, show]);
}

/** Asked as a menu opens: a list says neither how long its texts are nor which are of a branch. */
export async function refusalOf({ id, state }: Entry): Promise<KbKindRefusal | null> {
  if (state !== "live") return null;
  const found = await call("kb.kindRefusal", { id });
  return "ok" in found ? found.ok : null;
}

interface MenuOptions {
  t: AppContext["t"];
  item: CommandItem;
  places: Places;
  commands: EntryCommands;
  /** Why it cannot take its other kind now. */
  refusal: KbKindRefusal | null;
  onEdit(): void;
  onHistory(): void;
}

/** The epic and the project above it, for the two moves most made. */
function movesUp({ t, places, commands }: MenuOptions, entry: Entry): MenuAction[] {
  const { projectId, epicId } = places.get(entry.owner)?.place ?? {};
  const up: { owner: Owner; label: string }[] = [];
  if (entry.owner.level === "topic" && epicId != null) {
    const owner = { level: "epic", id: epicId } as const;
    up.push({ owner, label: t("kb.move_epic", { name: places.title(owner) }) });
  }
  if (entry.owner.level !== "project" && projectId !== undefined) {
    const owner = { level: "project", id: projectId } as const;
    up.push({ owner, label: t("kb.move_project", { name: places.title(owner) }) });
  }
  return up.map(({ owner, label }) => ({ label, icon: ArrowUp, run: () => commands.actions.move(entry, owner) }));
}

/** One line, named by the kind it gives. Off, it says why. */
function kindAction({ t, item, commands, refusal }: MenuOptions, entry: Entry): MenuAction {
  const to = otherKind(entry.kind);
  return item(`kb.to_${to}`, {
    ...(refusal && { disabled: true, why: kindRefusalText(t, refusal) }),
    run: () => void commands.actions.setKind(entry, to),
  });
}

/** After Open, Edit and History, which the head of a page has as buttons. */
export function entryMenu(options: MenuOptions, entry: Entry): MenuAction[] {
  const { commands, item } = options;
  const { actions } = commands;
  const save = item("kb.save_file", { run: () => void actions.saveAsFile(entry.id) });
  const remove = item("kb.delete", { run: () => void actions.remove(entry) });
  if (entry.state !== "live") {
    return [item("kb.make_live", { run: () => void actions.makeLive(entry) }), save, "line", remove];
  }
  return [
    item("kb.verify", { run: () => void actions.verify(entry) }),
    item("kb.retire", { run: () => void actions.retire(entry) }),
    ...(entry.kind === "memory" ? [item("kb.merge", { run: () => commands.mergeInto(entry) })] : []),
    kindAction(options, entry),
    save,
    "line",
    ...movesUp(options, entry),
    item("kb.move", { run: () => commands.moveTo(entry) }),
    "line",
    remove,
  ];
}

export function rowMenu(options: MenuOptions, entry: Entry, onOpen: (how?: { newTab: boolean }) => void): MenuAction[] {
  const { t, item, onEdit, onHistory } = options;
  return [
    { label: t("common.open"), icon: iconOf("tab.open"), run: () => onOpen() },
    item("record.open_new_tab", { run: () => onOpen({ newTab: true }), keyless: true }),
    "line",
    ...(entry.state === "live" ? [item("kb.edit", { run: onEdit })] : []),
    item("kb.history", { run: onHistory }),
    "line",
    ...entryMenu(options, entry),
  ];
}
