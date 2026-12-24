/** Choosing one thing by typing, asked for from anywhere: a menu, a key, a notice. */
import { useEffect, useState } from "react";
import { fold } from "../core/text.ts";
import { useApp } from "./context.ts";
import { Palette, type PaletteRow } from "./design/index.ts";
import { store } from "./sessions.ts";

export interface Pick {
  /** What is being chosen: "Move to…". */
  label: string;
  scope?: string;
  placeholder?: string;
  /** Found by their title then their path, or what answers a text. */
  rows: PaletteRow[] | ((query: string) => PaletteRow[] | Promise<PaletteRow[]>);
  /** Said when nothing matches. */
  message?: string;
  /** The last row: something new, named by what is typed. */
  create?: { label(query: string): string; run(query: string): void };
  onPick(id: string, event: { newTab: boolean }): void;
}

const picking = store<{ key: number; pick: Pick } | null>(null);
let asked = 0;

/** Opens over the page, and closes once something is chosen. */
export function pick(what: Pick): void {
  asked++;
  picking.set({ key: asked, pick: what });
}

const ROWS = 200;
const CREATE = "create";

/** The rows whose title has every word first, then those whose path has them. */
export function matching(rows: PaletteRow[], query: string): PaletteRow[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  const has = (text: string) => {
    const key = fold(text);
    return words.every((word) => key.includes(word));
  };
  const named = rows.filter(({ title }) => has(title));
  const first = new Set(named);
  return [...named, ...rows.filter((row) => !first.has(row) && has(`${row.title} ${row.path ?? ""}`))];
}

/** Once in the app. */
export function PickLayer() {
  const open = picking.use();
  return open && <Picking key={open.key} pick={open.pick} />;
}

function Picking({ pick: { label, scope = label, placeholder, rows, message, create, onPick } }: { pick: Pick }) {
  const { t } = useApp();
  const [query, setQuery] = useState("");
  const [answered, setAnswered] = useState<PaletteRow[]>([]);
  useEffect(() => {
    if (typeof rows !== "function") return;
    let stale = false;
    void Promise.resolve(rows(query)).then((found) => {
      if (!stale) setAnswered(found);
    });
    return () => {
      stale = true;
    };
  }, [rows, query]);
  const shown = (typeof rows === "function" ? answered : matching(rows, query)).slice(0, ROWS);
  const typed = query.trim();
  if (create && typed) shown.push({ id: CREATE, title: create.label(typed) });
  return (
    <Palette
      label={label}
      scope={scope}
      placeholder={placeholder ?? t("common.search")}
      query={query}
      groups={shown.length > 0 ? [{ label, rows: shown }] : []}
      message={shown.length === 0 ? message : undefined}
      hints={[]}
      onQuery={setQuery}
      onPick={(id, event) => {
        picking.set(null);
        if (id === CREATE) create?.run(typed);
        else onPick(id, event);
      }}
      onClose={() => picking.set(null)}
    />
  );
}
