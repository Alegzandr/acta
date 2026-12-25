/** The groups of a list folded to their header, for as long as the app runs (docs/design/components-records.md 5). */
import { useCommands } from "./commands/use-commands.ts";
import { usePane } from "./pane.ts";

export interface GroupFolds {
  isOpen(key: string): boolean;
  toggle(key: string): void;
}

export const toggled = (keys: readonly string[], key: string): string[] =>
  keys.includes(key) ? keys.filter((one) => one !== key) : [...keys, key];

interface Folding {
  /** The groups listed now. */
  keys: string[];
  folded: string[];
  onFold(folded: string[]): void;
  /** What a search finds is shown wherever it is. */
  searching?: boolean;
}

export function useGroupFolds({ keys, folded, onFold, searching = false }: Folding): GroupFolds {
  const pane = usePane();
  const shut = keys.filter((key) => folded.includes(key));
  useCommands(
    {
      "sections.collapse": {
        // Those not listed under the filters of now stay as they were left.
        run: () => onFold([...new Set([...folded, ...keys])]),
        disabled: searching || shut.length === keys.length,
      },
      "sections.expand": { run: () => onFold([]), disabled: searching || shut.length === 0 },
    },
    pane.scope,
  );
  return {
    isOpen: (key) => searching || !folded.includes(key),
    toggle: (key) => onFold(toggled(folded, key)),
  };
}
