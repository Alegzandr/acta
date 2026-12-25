/** Where a page is drawn: two can be side by side, and an inbox can be a view beside a page. */
import { type RefObject, use, useMemo } from "react";
import { bench } from "./workbench/bench.ts";
import { GroupContext } from "./workbench/group.ts";

export interface Pane {
  find<E extends HTMLElement = HTMLElement>(selector: string): E | null;
  /** Keys pressed with nothing focused are for the page last used, never for a view. */
  isFront(): boolean;
  /** Whether the list has room for its reader, as list.css decides it. An empty list has none to measure. */
  hasReader(): boolean;
  /** For `useCommands`: a view answers only while the focus is in it. */
  scope: RefObject<HTMLElement | null> | undefined;
}

export function usePane(): Pane {
  const group = use(GroupContext);
  const at = group && `${group.place}-${group.index}`;
  const isPage = group?.place === "page";
  return useMemo(() => {
    const box = () => (at === null ? document.body : document.querySelector<HTMLElement>(`[data-group="${at}"]`));
    const find: Pane["find"] = (selector) => box()?.querySelector(selector) ?? null;
    return {
      find,
      isFront: () => at === null || at === `page-${bench.get().layout.focused}`,
      hasReader() {
        const page = find(".a-page");
        return page !== null && page.clientWidth >= 960 && page.clientHeight >= 560;
      },
      scope: isPage
        ? undefined
        : {
            get current() {
              return box();
            },
          },
    };
  }, [at, isPage]);
}
