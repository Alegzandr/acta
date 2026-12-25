/** Which groups of a list page are folded, kept while the app runs as its filters are. */
import { useCommands } from "../commands/use-commands.ts";
import { useView } from "./views.ts";

/**
 * `keep`: before rows are folded away, the one being read stays the chosen one.
 * `searching`: every group shows what was found, and its fold comes back after.
 * `Mod+Shift+[` and `]` fold and unfold all of `groups`.
 */
export function useGroupFolds(page: string, groups: string[], keep: () => void, searching = false) {
  const [{ folded }, setView] = useView<{ folded: string[] }>(`${page}.folds`, { folded: [] });
  const isFolded = (group: string) => !searching && folded.includes(group);
  const open = (group: string) => setView({ folded: folded.filter((one) => one !== group) });
  useCommands({
    "sections.collapse": {
      run: () => {
        keep();
        setView({ folded: [...new Set([...folded, ...groups])] });
      },
      disabled: searching || groups.every(isFolded),
    },
    "sections.expand": {
      run: () => setView({ folded: folded.filter((one) => !groups.includes(one)) }),
      disabled: !groups.some(isFolded),
    },
  });
  /** For `ListGroup`; none while searching, when there is nothing to fold. */
  const fold = (group: string, unread = false) =>
    searching
      ? undefined
      : {
          folded: isFolded(group),
          unread,
          onToggle: () => {
            if (isFolded(group)) return open(group);
            keep();
            setView({ folded: [...folded, group] });
          },
        };
  return { isFolded, open, fold };
}
