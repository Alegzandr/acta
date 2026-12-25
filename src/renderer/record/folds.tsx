import { type ReactNode, useCallback, useMemo } from "react";
import { useCommands } from "../commands/use-commands.ts";
import { useApp } from "../context.ts";
import { FoldsProvider } from "../design/index.ts";
import { toggled } from "../group-folds.ts";

const PLAN = ["overview", "week", "description", "topics", "messages", "questions", "knowledge", "transcripts"];
/** What folds on the pages of a kind. */
const SECTIONS = {
  project: PLAN,
  epic: PLAN,
  topic: ["description", "timeline", "messages", "questions", "knowledge", "transcripts"],
};
type Kind = keyof typeof SECTIONS;

const NO_GROUPS = { open: 0, folded: 0, fold: () => {} };

/** Sections folded on one page of a kind are folded on all of them: what is hidden stays hidden. */
export function Folds({
  kind,
  own,
  groups = NO_GROUPS,
  children,
}: {
  kind: Kind;
  own?: { id: string; fold: string };
  /** The groups of its table, which fold with the sections when all do. */
  groups?: { open: number; folded: number; fold(all: boolean): void };
  children: ReactNode;
}) {
  const { preferences, setPreferences } = useApp();
  const { folds, unfolded } = preferences;
  // One section of an epic is folded until that very page unfolds it.
  const ownKey = own && `${own.id}.${own.fold}`;
  const ownFold = own?.fold;
  const value = useMemo(() => {
    const folded = new Set(folds.filter((key) => key.startsWith(`${kind}.`)).map((key) => key.slice(kind.length + 1)));
    if (ownKey && ownFold) {
      if (unfolded.includes(ownKey)) folded.delete(ownFold);
      else folded.add(ownFold);
    }
    return {
      folded,
      onToggle: (fold: string) =>
        setPreferences((p) =>
          ownKey && fold === ownFold
            ? { unfolded: toggled(p.unfolded, ownKey) }
            : { folds: toggled(p.folds, `${kind}.${fold}`) },
        ),
    };
  }, [folds, unfolded, kind, ownKey, ownFold, setPreferences]);
  const { folded } = value;
  const fold = (all: boolean) => {
    groups.fold(all);
    setPreferences((p) => ({
      folds: [
        ...p.folds.filter((key) => !key.startsWith(`${kind}.`)),
        ...(all ? SECTIONS[kind].filter((one) => one !== ownFold).map((one) => `${kind}.${one}`) : []),
      ],
      ...(ownKey && { unfolded: [...p.unfolded.filter((key) => key !== ownKey), ...(all ? [] : [ownKey])] }),
    }));
  };
  useCommands({
    "sections.collapse": {
      run: () => fold(true),
      disabled: groups.open === 0 && SECTIONS[kind].every((one) => folded.has(one)),
    },
    "sections.expand": { run: () => fold(false), disabled: folded.size === 0 && groups.folded === 0 },
  });
  return <FoldsProvider value={value}>{children}</FoldsProvider>;
}

/** Opens a section of the pages of a kind, for what is about to be shown in it. */
export function useUnfold(kind: Kind): (fold: string) => void {
  const { setPreferences } = useApp();
  return (fold) =>
    setPreferences((p) =>
      p.folds.includes(`${kind}.${fold}`) ? { folds: p.folds.filter((key) => key !== `${kind}.${fold}`) } : {},
    );
}

/** A group folded until someone unfolds it on that page: `T-42.closed`. */
export function useUnfolded(key: string): [boolean, () => void] {
  const { preferences, setPreferences } = useApp();
  const toggle = useCallback(
    () => setPreferences((p) => ({ unfolded: toggled(p.unfolded, key) })),
    [key, setPreferences],
  );
  return [preferences.unfolded.includes(key), toggle];
}
