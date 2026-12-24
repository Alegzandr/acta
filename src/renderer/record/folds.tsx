import { type ReactNode, useCallback, useMemo } from "react";
import { useApp } from "../context.ts";
import { FoldsProvider } from "../design/index.ts";

type Kind = "project" | "epic" | "topic" | "contact";

const toggled = (keys: string[], key: string) =>
  keys.includes(key) ? keys.filter((one) => one !== key) : [...keys, key];

/** Sections folded on one page of a kind are folded on all of them: what is hidden stays hidden. */
export function Folds({
  kind,
  own,
  children,
}: {
  kind: Kind;
  own?: { id: string; fold: string };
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
