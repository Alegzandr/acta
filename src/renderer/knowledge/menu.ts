/** What can be done with an entry, from its row, its page and the keys. */
import {
  ArrowUp,
  Check,
  CircleOff,
  CornerUpRight,
  Download,
  FileText,
  Folder,
  History,
  Layers,
  type LucideIcon,
  Merge,
  Pencil,
  Pin,
  RotateCcw,
  Trash2,
} from "lucide-react";
import { useMemo } from "react";
import type { KbKind, KbKindRefusal, KbSummary, Level, Owner } from "../../core/model.ts";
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
function kindAction({ t, commands, refusal }: MenuOptions, entry: Entry): MenuAction {
  const to = otherKind(entry.kind);
  return {
    ...{ label: t(`cmd.kb_to_${to}`), icon: KB_ICONS[to] },
    ...(refusal && { disabled: true, why: kindRefusalText(t, refusal) }),
    run: () => void commands.actions.setKind(entry, to),
  };
}

/** After Open, Edit and History, which the head of a page has as buttons. */
export function entryMenu(options: MenuOptions, entry: Entry): MenuAction[] {
  const { t, commands } = options;
  const { actions } = commands;
  const save: MenuAction = {
    ...{ label: t("kb.save_file"), icon: Download, run: () => void actions.saveAsFile(entry.id) },
  };
  const remove: MenuAction = {
    ...{ label: t("common.delete"), icon: Trash2, danger: true, run: () => void actions.remove(entry) },
  };
  if (entry.state !== "live") {
    return [
      { label: t("kb.make_live"), icon: RotateCcw, run: () => void actions.makeLive(entry) },
      ...[save, "line" as const, remove],
    ];
  }
  return [
    { label: t("kb.verify"), icon: Check, keys: "V", run: () => void actions.verify(entry) },
    "line",
    ...movesUp(options, entry),
    { label: t("kb.move_to"), icon: CornerUpRight, keys: "M", run: () => commands.moveTo(entry) },
    ...(entry.kind === "memory"
      ? [{ label: t("kb.merge_into"), icon: Merge, run: () => commands.mergeInto(entry) }]
      : []),
    kindAction(options, entry),
    save,
    "line",
    { label: t("kb.retire"), icon: CircleOff, run: () => void actions.retire(entry) },
    remove,
  ];
}

export function rowMenu(options: MenuOptions, entry: Entry, onOpen: () => void): MenuAction[] {
  const { t, onEdit, onHistory } = options;
  return [
    { label: t("common.open"), run: onOpen },
    ...(entry.state === "live" ? [{ label: t("common.edit"), icon: Pencil, run: onEdit }] : []),
    { label: t("kb.show_history"), icon: History, run: onHistory },
    "line",
    ...entryMenu(options, entry),
  ];
}
