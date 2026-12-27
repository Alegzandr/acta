/** Choosing one thing from a list by typing, in the place of the palette. */
import { Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { flushSync } from "react-dom";
import { useKeyNames } from "./commands/hints.ts";
import { useApp } from "./context.ts";
import { Palette, type PaletteRow } from "./design/index.ts";
import { arrange, choices } from "./palette/model.ts";
import { store } from "./store.ts";
import { thenFocusPage } from "./workbench/focus.ts";

export interface Pick {
  /** What is being chosen: "Go to heading…". */
  label: string;
  /** On the chip before the field; the label when absent. */
  scope?: string;
  placeholder?: string;
  /** Filtered here, or searched by the caller for each text typed. */
  rows: PaletteRow[] | ((query: string) => PaletteRow[] | Promise<PaletteRow[]>);
  /** Said when nothing matches. */
  message?: string;
  /** A last row that makes something of what was typed. */
  create?: { label: (query: string) => string; run: (query: string) => void };
  onPick?: (id: string, event: { newTab: boolean }) => void;
}

const picking = store<{ pick: Pick } | null>(null);
/** Closes by itself once something is chosen. */
export const pick = (asked: Pick) => picking.set({ pick: asked });

/** Drawn at first, and again each time the end of the list comes near. */
const ROWS = 200;
const CREATE = "\u0000create";

/** Mounted once, in the app. */
export function PickLayer() {
  const open = picking.use();
  const [seen, setSeen] = useState({ open, id: 0 });
  // Another list is another field, even when one opens the next.
  if (open !== seen.open) setSeen({ open, id: seen.id + 1 });
  return open && <Picker key={seen.id} {...open.pick} />;
}

function Picker({ label, scope, placeholder, rows, message, create, onPick }: Pick) {
  const { t } = useApp();
  const keyName = useKeyNames();
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(ROWS);
  const [found, setFound] = useState<{ query: string; rows: PaletteRow[] } | null>(null);
  useEffect(() => {
    if (Array.isArray(rows)) return;
    let stale = false;
    void Promise.resolve(rows(query)).then((next) => {
      if (!stale) setFound({ query, rows: next });
    });
    return () => {
      stale = true;
    };
  }, [rows, query]);

  const typed = query.trim();
  const shown = Array.isArray(rows)
    ? arrange(choices(rows, query), "choices", limit, query).map(({ of, matches }) => ({ ...of, matches }))
    : (found?.rows ?? []);
  /** Until its rows come, those of the text before are shown. */
  const current = Array.isArray(rows) || found?.query === query;
  const nothing = shown.length === 0 && typed !== "" && current;
  const made = create && typed !== "" ? [{ id: CREATE, title: create.label(typed), icon: Plus }] : [];
  const all = [...shown, ...made];
  const close = () => picking.set(null);
  return (
    <Palette
      label={label}
      scope={scope ?? label}
      placeholder={placeholder ?? t("common.search")}
      query={query}
      groups={all.length > 0 ? [{ label, rows: all }] : []}
      message={nothing && !create ? (message ?? t("palette.no_choice", { query: typed })) : undefined}
      hints={[
        {
          keys: keyName("Enter"),
          label: t(onPick ? "palette.hint.choose" : "palette.hint.create", { keys: "" }).trim(),
        },
        { keys: keyName("Escape"), label: t("palette.hint.close", { keys: "" }).trim() },
      ]}
      onQuery={(next) => {
        setQuery(next);
        setLimit(ROWS);
      }}
      onEnd={() => shown.length === limit && setLimit(limit + ROWS)}
      onPick={(id, event) => {
        if (!current) return;
        // The focus is back where it was before anything is done with the choice.
        flushSync(close);
        thenFocusPage(() => (id === CREATE ? create?.run(typed) : onPick?.(id, event)));
      }}
      onClose={close}
    />
  );
}
