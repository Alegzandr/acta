/**
 * Where the keyboard is among the areas, and how it gets to a view: at once
 * when the view is on screen, when it appears if it still has to load.
 */
import type { Place, ViewId } from "../../shared/layout.ts";
import { store } from "../store.ts";
import { bench, bring, currentRoute, isShown, putAway } from "./bench.ts";

const CONTROLS = "a[href], button, input, textarea, select, [contenteditable=true], [tabindex]";
/** A disabled control keeps its `tabIndex` and takes no focus. */
const usable = (element: HTMLElement) =>
  element.tabIndex >= 0 && !element.matches(":disabled") && element.checkVisibility();

/** What had the focus last in each group, by its place in the window. */
const lastIn = new Map<string, HTMLElement>();
const stopOf = (element: Element | null) => element?.closest<HTMLElement>("[data-group]") ?? null;

export function rememberFocus(): () => void {
  const onFocus = (e: FocusEvent) => {
    const stop = e.target instanceof HTMLElement ? stopOf(e.target) : null;
    if (stop?.dataset.group) lastIn.set(stop.dataset.group, e.target as HTMLElement);
  };
  document.addEventListener("focusin", onFocus);
  return () => document.removeEventListener("focusin", onFocus);
}

/** The first thing of its content that takes the focus, else its tab, else itself. */
function focusFirst(stop: HTMLElement): void {
  const chosen = stop.querySelector<HTMLElement>("[data-autofocus]");
  if (chosen && usable(chosen)) return void chosen.focus({ preventScroll: true });
  const all = [...stop.querySelectorAll<HTMLElement>(CONTROLS)].filter(usable);
  const first = all.find((element) => !element.closest(".a-strip, .a-area-header")) ?? all[0];
  if (first) return void first.focus({ preventScroll: true });
  stop.tabIndex = -1;
  stop.focus({ preventScroll: true });
}

function focusStop(stop: HTMLElement): void {
  const last = lastIn.get(stop.dataset.group ?? "");
  if (last && stop.contains(last) && usable(last)) last.focus({ preventScroll: true });
  else focusFirst(stop);
}

/** In reading order: the left sidebar, the page groups, the bottom panel, the right sidebar. */
const stops = () =>
  [...document.querySelectorAll<HTMLElement>("[data-group]")].filter((stop) => stop.checkVisibility());

export function focusArea(by: 1 | -1): void {
  const all = stops();
  if (all.length === 0) return;
  // Nothing focused counts as the page.
  const at = all.indexOf((stopOf(document.activeElement) ?? pageGroup()) as HTMLElement);
  const next = at < 0 ? (by > 0 ? 0 : all.length - 1) : (at + by + all.length) % all.length;
  const stop = all[next];
  if (stop) focusStop(stop);
}

/** The group that has the focus, else the page group last used. */
export function groupInFocus(): { place: Place; index: number; element: HTMLElement | null } {
  const element = stopOf(document.activeElement);
  const [place, index] = (element?.dataset.group ?? `page-${bench.get().layout.focused}`).split("-");
  return { place: place as Place, index: Number(index), element: element ?? pageGroup() };
}

const pageGroup = () => document.querySelector<HTMLElement>(`[data-group="page-${bench.get().layout.focused}"]`);
/** The page the focused group shows. */
export function focusPage(): void {
  const stop = pageGroup();
  if (stop) focusStop(stop);
}
/**
 * Runs what may open a page by its name, or a new one. The page then has the
 * keyboard: the row or the terminal it was asked from is about something else.
 * The page as a whole, as what it holds may still load; it goes from there to
 * where it was (kept-place.ts).
 */
export function thenFocusPage(open: () => void): void {
  const before = currentRoute();
  open();
  const stop = pageGroup();
  const at = document.activeElement;
  if (!stop || currentRoute() === before || at === document.body || stop.contains(at)) return;
  stop.tabIndex = -1;
  stop.focus({ preventScroll: true });
}
export function focusGroupAt(place: Place, index: number): void {
  const stop = document.querySelector<HTMLElement>(`[data-group="${place}-${index}"]`);
  if (stop) focusStop(stop);
}

// ---- views ----

const asked = store<{ view: ViewId | null }>({ view: null });
/** Read by a view to run its effect again when the focus is asked for. */
export const useFocusAsked = asked.use;
/** True once for the view the focus was asked for: it takes it now. */
export function takeFocus(view: ViewId): boolean {
  if (asked.get().view !== view) return false;
  // Nothing to draw again for: the object stays the same.
  asked.get().view = null;
  return true;
}

export const viewElement = (view: ViewId) => document.querySelector<HTMLElement>(`[data-view="${view}"]`);

/** Shows a view where it was last, with the focus. False for Inbox and Knowledge while they are pages. */
export function focusView(view: ViewId): boolean {
  if (!bring(view)) return false;
  asked.set({ view });
  return true;
}

/** Where the focus waits while a view reads what it lists. */
let waitingOn: { view: ViewId; element: Element | null } | null = null;
/** True once for a view that was given the focus before it had its list: it may take it now, if nobody moved it since. */
export function claimFocus(view: ViewId): boolean {
  if (waitingOn?.view !== view) return false;
  const { element } = waitingOn;
  waitingOn = null;
  return document.activeElement === element;
}

/** Called by a view once it is drawn, after its own content had its chance. */
export function focusInside(view: ViewId): void {
  const frame = viewElement(view);
  if (!frame) return;
  const stop = stopOf(frame);
  const last = lastIn.get(stop?.dataset.group ?? "");
  if (last && frame.contains(last) && usable(last)) last.focus({ preventScroll: true });
  else focusFirst(frame);
  waitingOn = { view, element: document.activeElement };
}

/** For a key. Hidden: shown and focused. Seen: focused. Focused: put away, and the page takes the focus. */
export function toggleView(view: ViewId): boolean {
  const focused = isShown(view) && viewElement(view)?.contains(document.activeElement);
  return focused ? leave(view) : focusView(view);
}

/** For its button, which has taken the focus by the time it is clicked: seen or not is all it says. */
export const switchView = (view: ViewId): boolean => (isShown(view) ? leave(view) : focusView(view));

function leave(view: ViewId): true {
  putAway(view);
  // Once the page is what is left.
  setTimeout(focusPage);
  return true;
}
