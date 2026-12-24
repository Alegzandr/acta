import type { LucideIcon } from "lucide-react";
import { type ReactNode, useState } from "react";
import { flushSync } from "react-dom";
import { fold } from "../../core/text.ts";
import { useApp } from "../context.ts";
import { Palette } from "../design/index.ts";

export interface Choice {
  id: string;
  title: string;
  /** What choosing it does, or where it is. */
  detail?: string;
  icon?: LucideIcon;
  lead?: ReactNode;
  /** Why it cannot be chosen: said under the field, and the list stays. */
  refusal?: string;
  run(): void;
}

const ROWS = 200;

/** The rows a text finds: those whose title has every word first, then by their detail. */
export function found<T extends { title: string; detail?: string }>(choices: T[], query: string): T[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return choices;
  const has = (text: string) => {
    const key = fold(text);
    return words.every((word) => key.includes(word));
  };
  const byTitle = choices.filter(({ title }) => has(title));
  const others = choices.filter((one) => !byTitle.includes(one) && has(`${one.title} ${one.detail ?? ""}`));
  return [...byTitle, ...others];
}

interface Props {
  /** What is being chosen: "Move to…". */
  label: string;
  choices: Choice[];
  onClose(): void;
}

/** Where something goes, chosen by typing, in the place of the palette. */
export function Choose({ label, choices, onClose }: Props) {
  const { t } = useApp();
  const [query, setQuery] = useState("");
  const [refused, setRefused] = useState<string | null>(null);
  const rows = found(choices, query).slice(0, ROWS);
  return (
    <Palette
      label={label}
      placeholder={t("common.search")}
      scope={label}
      query={query}
      message={refused ?? undefined}
      groups={
        rows.length > 0
          ? [{ label, rows: rows.map(({ detail, run: _, refusal: __, ...row }) => ({ ...row, path: detail })) }]
          : []
      }
      hints={[]}
      onQuery={(next) => {
        setRefused(null);
        setQuery(next);
      }}
      onPick={(id) => {
        const choice = choices.find((one) => one.id === id);
        if (!choice) return;
        if (choice.refusal) return setRefused(choice.refusal);
        // Closed first: what runs finds the focus back on its row.
        flushSync(onClose);
        choice.run();
      }}
      onClose={onClose}
    />
  );
}
