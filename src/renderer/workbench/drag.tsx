/**
 * Dragging a tab, or the header of a view, to another place of the window.
 * Nothing moves until the drop: a chip follows the pointer and a frame shows
 * where the tab will be. Esc, a drop on nothing or the window losing the focus
 * leaves everything as it was.
 */
import { useEffect, useRef, useState } from "react";
import type { Tab } from "../../shared/layout.ts";
import { activeTab, isPageTab, type Place } from "../../shared/layout.ts";
import { bench, pageViewOf } from "./bench.ts";
import { roomRect } from "./room.ts";
import { type Rect, type Scene, type Zone, zoneAt } from "./zones.ts";

const THRESHOLD = 4;
const CHIP_OFFSET = 12;
/** The chip stays whole at the edge of the window. */
const CHIP_EDGE = 8;

const rectOf = (element: Element): Rect => {
  const { x, y, width, height } = element.getBoundingClientRect();
  return { x, y, width, height };
};

/** The tab under the pointer; on the header of a view alone in its group, that view. */
function tabAt(target: Element): { tab: Tab; element: HTMLElement } | null {
  if (target.closest("button, input, a, .a-strip-end")) return null;
  const group = target.closest<HTMLElement>("[data-group]");
  const own = target.closest<HTMLElement>("[data-tab]");
  if (!group) return null;
  if (own?.dataset.tab && own.closest(".w-strip")) return { tab: own.dataset.tab as Tab, element: own };
  const header = target.closest<HTMLElement>(".a-area-header, .w-strip");
  const { place, index } = placeOf(group);
  const tabs = bench.get().layout[place].groups[index];
  const tab = tabs?.tabs.length === 1 && place !== "page" ? activeTab(tabs) : undefined;
  return header && tab ? { tab, element: header } : null;
}

export const groupKey = (place: Place, index: number) => `${place}-${index}`;
function placeOf(group: HTMLElement): { place: Place; index: number } {
  const [place, index] = (group.dataset.group ?? "page-0").split("-");
  return { place: place as Place, index: Number(index) };
}

function sceneOf(tab: Tab): Scene | null {
  const body = roomRect();
  const page = document.querySelector("[data-page-area]");
  if (!body || !page) return null;
  const groups = [...document.querySelectorAll<HTMLElement>("[data-group]")].map((element) => {
    const { place, index } = placeOf(element);
    const strip = element.querySelector(".w-strip");
    const tabs = strip ? [...strip.querySelectorAll("[data-tab]")].map(rectOf) : [];
    return { place, group: index, rect: rectOf(element), strip: strip && rectOf(strip), tabs };
  });
  const as = isPageTab(tab) ? pageViewOf(tab) : null;
  return { layout: bench.get().layout, tab, as, body, page: rectOf(page), groups };
}

interface Drag {
  tab: Tab;
  label: string;
  zone: Zone | null;
  /** Where the chip appears; it then follows the pointer by itself. */
  start: string;
}
const besidePointer = (e: PointerEvent) =>
  `min(${e.clientX + CHIP_OFFSET}px, 100vw - 100% - ${CHIP_EDGE}px) min(${e.clientY + CHIP_OFFSET}px, 100vh - 100% - ${CHIP_EDGE}px)`;

export function TabDrag({ onDrop }: { onDrop: (tab: Tab, zone: Zone) => void }) {
  const [drag, setDrag] = useState<Drag | null>(null);
  const chip = useRef<HTMLDivElement>(null);
  const drop = useRef(onDrop);
  drop.current = onDrop;

  useEffect(() => {
    let pressed: { x: number; y: number; tab: Tab; element: HTMLElement } | null = null;
    let scene: Scene | null = null;
    let now: Drag | null = null;

    const show = (next: Drag | null) => {
      now = next;
      setDrag(next);
    };
    const end = () => {
      if (pressed) delete pressed.element.dataset.dragged;
      pressed = null;
      scene = null;
      delete document.body.dataset.dragging;
      if (now) show(null);
    };
    const onDown = (e: PointerEvent) => {
      const found = e.button === 0 && e.target instanceof Element ? tabAt(e.target) : null;
      if (found) pressed = { x: e.clientX, y: e.clientY, ...found };
    };
    const onMove = (e: PointerEvent) => {
      if (!pressed) return;
      if (e.buttons === 0) return end();
      if (!scene) {
        if (Math.hypot(e.clientX - pressed.x, e.clientY - pressed.y) < THRESHOLD) return;
        scene = sceneOf(pressed.tab);
        if (!scene) return end();
        pressed.element.dataset.dragged = "";
        const name = pressed.element.querySelector(".a-truncate, span") ?? pressed.element;
        show({ tab: pressed.tab, label: name.textContent ?? "", zone: null, start: besidePointer(e) });
      }
      const zone = zoneAt(scene, { x: e.clientX, y: e.clientY });
      document.body.dataset.dragging = zone ? "over" : "nowhere";
      // Moved without React: only the zones are drawn again.
      if (chip.current) chip.current.style.translate = besidePointer(e);
      if (now && JSON.stringify(zone) !== JSON.stringify(now.zone)) show({ ...now, zone });
    };
    const onUp = () => {
      const dropped = now;
      const moved = scene !== null;
      end();
      if (!moved) return;
      // The click that ends a drag chooses no tab.
      const swallow = (e: MouseEvent) => e.stopPropagation();
      window.addEventListener("click", swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener("click", swallow, true));
      if (dropped?.zone) drop.current(dropped.tab, dropped.zone);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !scene) return;
      e.preventDefault();
      e.stopPropagation();
      end();
    };
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", end);
    window.addEventListener("blur", end);
    window.addEventListener("keydown", onKey, true);
    return () => {
      end();
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", end);
      window.removeEventListener("blur", end);
      window.removeEventListener("keydown", onKey, true);
    };
  }, []);

  if (!drag) return null;
  const { preview, line } = drag.zone ?? {};
  return (
    <div className="w-drag" data-floating aria-hidden>
      {preview && (
        <div
          className="w-preview"
          data-line={line}
          style={{ left: preview.x, top: preview.y, width: preview.width, height: preview.height }}
        />
      )}
      <div className="w-chip a-truncate" ref={chip} style={{ translate: drag.start }}>
        {drag.label}
      </div>
    </div>
  );
}
