/** Where a page is drawn: two can be side by side, and an inbox can be a view beside a page. */
import { type RefObject, use, useEffect, useMemo, useState } from "react";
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

/** `hasReader`, followed as the page grows and shrinks. */
export function useHasReader(): boolean {
  const pane = usePane();
  const [has, setHas] = useState(true);
  useEffect(() => {
    // An empty page gives way to a list: the box they are in stays.
    const page = pane.find(".a-page");
    const around = page?.closest("[data-group]") ?? page;
    if (!around) return;
    const seen = new ResizeObserver(() => setHas(pane.hasReader()));
    seen.observe(around);
    return () => seen.disconnect();
  }, [pane]);
  return has;
}
