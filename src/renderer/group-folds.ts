/** The groups of a list folded to their header, for as long as the app runs (docs/design/components-records.md 5). */
import { useCommands } from "./commands/use-commands.ts";
import type { ListedGroup } from "./list-keys.ts";
import { usePane } from "./pane.ts";

export interface GroupFolds {
  isOpen(key: string): boolean;
  /** What the header takes: nothing during a search, which shows everything and changes no fold. */
  header(key: string, unread?: boolean): { id: string; open: boolean; unread: boolean; onToggle(): void } | undefined;
  /** For `useChoice`: the headers are stops while they fold. */
  stops(groups: { key: string; ids: number[] }[]): ListedGroup[] | undefined;
}

export const toggled = (keys: readonly string[], key: string): string[] =>
  keys.includes(key) ? keys.filter((one) => one !== key) : [...keys, key];

/** The row with the focus goes with its group: the header takes it. */
function focusHead(): void {
  const row = document.activeElement?.closest(".a-item, .a-table-row");
  row?.closest("section")?.querySelector<HTMLElement>("[data-group-head]")?.focus({ preventScroll: true });
}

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
        run: () => {
          focusHead();
          onFold([...new Set([...folded, ...keys])]);
        },
        disabled: searching || shut.length === keys.length,
      },
      "sections.expand": { run: () => onFold([]), disabled: searching || shut.length === 0 },
    },
    pane.scope,
  );
  const isOpen = (key: string) => searching || !folded.includes(key);
  return {
    isOpen,
    header: (key, unread = false) =>
      searching ? undefined : { id: key, open: isOpen(key), unread, onToggle: () => onFold(toggled(folded, key)) },
    stops: (groups) => (searching ? undefined : groups.map((group) => ({ ...group, open: isOpen(group.key) }))),
  };
}
