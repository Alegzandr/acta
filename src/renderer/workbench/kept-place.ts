/**
 * A page comes back as it was left: scrolled where it was, and the keyboard
 * where it was (docs/design/interaction.md 6.6). Its content may come after it,
 * so the place is looked for until it is there, or until the person moves on.
 */
import { type RefObject, useLayoutEffect } from "react";
import type { KeptPlace, KeptPlaces } from "../../shared/places.ts";
import { isKept, type Route, routeKey } from "../../shared/route.ts";
import { bench } from "./bench.ts";

const SAVE_MS = 500;
/** Content that takes longer is not waited for. */
const COMES_MS = 3_000;

type Place = { scroll: Record<string, number>; focus?: string };
const places = new Map<string, Place>();
let save: (places: KeptPlaces) => void = () => {};
let timer: ReturnType<typeof setTimeout> | undefined;

/** Files and diffs too, while the app runs. */
const keyOf = (route: Route) => routeKey(route) ?? JSON.stringify(route);

export function openPlaces(kept: KeptPlaces, keep: typeof save): void {
  places.clear();
  for (const [key, { scroll = {}, focus }] of Object.entries(kept)) places.set(key, { scroll, focus });
  save = keep;
}

/** The page opens at another place, that was asked for. */
export function forgetPlace(route: Route): void {
  const place = places.get(keyOf(route));
  if (!place) return;
  place.scroll = {};
  delete place.focus;
}

/** Those of the pages the tabs show. */
export function savePlaces(): void {
  clearTimeout(timer);
  const shown = Object.values(bench.get().histories).flatMap((history) => history?.routes[history.at] ?? []);
  const kept = shown.filter(isKept).flatMap((route): [string, KeptPlace][] => {
    const place = places.get(keyOf(route));
    return place ? [[keyOf(route), place]] : [];
  });
  save(Object.fromEntries(kept));
}
function saveSoon(): void {
  clearTimeout(timer);
  timer = setTimeout(savePlaces, SAVE_MS);
}

const styleOf = (element: Element | null) => [...(element?.classList ?? [])].find((name) => /^[a-z]-/.test(name));
const selectorOf = (name: string) => {
  const [above, own] = name.split(".");
  return `.${above} > .${own}`;
};
/** By its style and that of what it is in, which are fixed names: `a-topic-log.a-region.0`. */
function nameOf(box: HTMLElement, element: HTMLElement): string | null {
  const [above, own] = [styleOf(element.parentElement), styleOf(element)];
  if (!above || !own) return null;
  const name = `${above}.${own}`;
  return `${name}.${[...box.querySelectorAll(selectorOf(name))].indexOf(element)}`;
}
const scrollerAt = (box: HTMLElement, name: string) =>
  box.querySelectorAll<HTMLElement>(selectorOf(name))[Number(name.split(".")[2])];

export function useKeptPlace(box: RefObject<HTMLElement | null>, route: Route | null): void {
  const key = route && keyOf(route);
  useLayoutEffect(() => {
    const page = box.current;
    if (!page || !key) return;
    const place = places.get(key) ?? { scroll: {} };
    places.set(key, place);

    // ---- coming back ----
    const wanted = new Map(Object.entries(place.scroll));
    let focus = place.focus;
    const group = page.closest<HTMLElement>("[data-group]");
    const look = () => {
      for (const [name, top] of wanted) {
        const scroller = scrollerAt(page, name);
        if (!scroller || scroller.scrollHeight - scroller.clientHeight < top) continue;
        scroller.scrollTop = top;
        wanted.delete(name);
      }
      const { activeElement: at } = document;
      const free = at === document.body || at === group;
      if (focus && !free) focus = undefined;
      const row = focus && page.querySelector<HTMLElement>(`[data-focus="${CSS.escape(focus)}"]`);
      if (row && group?.dataset.group === `page-${bench.get().layout.focused}`) {
        row.focus({ preventScroll: true });
        focus = undefined;
      }
      if (wanted.size === 0 && !focus) stop();
    };
    const content = new MutationObserver(look);
    const end = () => {
      // Shorter than it was: its end, then.
      for (const [name, top] of wanted) scrollerAt(page, name)?.scrollTo({ top });
      stop();
    };
    const late = setTimeout(end, COMES_MS);
    const moves = ["wheel", "pointerdown", "keydown"] as const;
    function stop(): void {
      content.disconnect();
      clearTimeout(late);
      wanted.clear();
      focus = undefined;
      for (const name of moves) window.removeEventListener(name, stop, true);
    }
    content.observe(page, { childList: true, subtree: true });
    for (const name of moves) window.addEventListener(name, stop, { capture: true, passive: true });
    look();

    // ---- being there ----
    const onScroll = (e: Event) => {
      const scroller = e.target;
      if (!(scroller instanceof HTMLElement)) return;
      const name = nameOf(page, scroller);
      if (!name || wanted.has(name)) return;
      if (scroller.scrollTop > 0) place.scroll[name] = scroller.scrollTop;
      else delete place.scroll[name];
      saveSoon();
    };
    const onFocus = (e: FocusEvent) => {
      if (focus) return;
      place.focus = (e.target as Element).closest<HTMLElement>("[data-focus]")?.dataset.focus;
    };
    page.addEventListener("scroll", onScroll, true);
    page.addEventListener("focusin", onFocus);
    return () => {
      stop();
      page.removeEventListener("scroll", onScroll, true);
      page.removeEventListener("focusin", onFocus);
      saveSoon();
    };
  }, [box, key]);
}
