/**
 * The place of a web page in the window. The page itself is drawn over it by
 * the system, above everything Acta draws: it is off screen while something
 * floats there.
 */
import { useEffect, useRef, useState } from "react";
import type { WebInstance } from "../../shared/web.ts";
import { useApp } from "../context.ts";
import { zoom } from "../zoom.ts";
import { enterWeb } from "./store.ts";
import "./web.css";

const DRAG = ".w-drag";
/** They take the whole window. */
const OVER_ALL = "dialog[open]";
/** These hide it where they are. */
const FLOATING = ".a-menu, .a-overlay, .a-toast, [data-floating]";
/** Beside a page wider than this, toasts have no room left. */
const TOAST_ROOM = 440;

type Cover = "drag" | "overlay" | null;

function coverOf(slot: DOMRect): Cover {
  if (document.querySelector(DRAG)) return "drag";
  if (document.querySelector(OVER_ALL)) return "overlay";
  const covers = [...document.querySelectorAll(FLOATING)].some((element) => {
    const { left, right, top, bottom, width } = element.getBoundingClientRect();
    return width > 0 && left < slot.right && right > slot.left && top < slot.bottom && bottom > slot.top;
  });
  return covers ? "overlay" : null;
}

/** Toasts go beside the web pages at the right of the window. */
function moveToasts(): void {
  const lefts = [...document.querySelectorAll("[data-web]")]
    .map((slot) => slot.getBoundingClientRect())
    .filter(({ right, bottom }) => right > window.innerWidth - TOAST_ROOM && bottom > window.innerHeight - TOAST_ROOM)
    .map(({ left }) => left)
    .filter((left) => left >= TOAST_ROOM);
  const right = lefts.length > 0 ? `${Math.round(window.innerWidth - Math.min(...lefts))}px` : "";
  document.documentElement.style.setProperty("--web-right", right);
}

interface WebSlotProps {
  web: WebInstance;
  label: string;
  /** Said in its place while something is over it. */
  hidden: string;
}

export function WebSlot({ web: { key }, label, hidden }: WebSlotProps) {
  const { t } = useApp();
  const box = useRef<HTMLDivElement>(null);
  const [cover, setCover] = useState<Cover>(null);
  // Its pixels are not the window's.
  const { applied } = zoom.use();

  // biome-ignore lint/correctness/useExhaustiveDependencies: placed again in the new zoom
  useEffect(() => {
    const slot = box.current;
    if (!slot) return;
    let sent = "";
    let frame = 0;
    const look = () => {
      frame = 0;
      const rect = slot.getBoundingClientRect();
      // First: a toast that can go beside the page does not cover it.
      moveToasts();
      const covered = coverOf(rect);
      setCover(covered);
      const { x, y, width, height } = rect;
      const at = covered || width < 1 || height < 1 ? null : { x, y, width, height };
      const text = JSON.stringify(at);
      if (text === sent) return;
      sent = text;
      window.acta.web.place(key, at);
    };
    const soon = () => {
      frame ||= requestAnimationFrame(look);
    };
    look();
    const sizes = new ResizeObserver(soon);
    sizes.observe(slot);
    // What floats comes and goes at the root of the document, or in the view.
    const changes = new MutationObserver(soon);
    const attributeFilter = ["open", "class", "style", "data-floating"];
    changes.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter });
    window.addEventListener("resize", soon);
    return () => {
      cancelAnimationFrame(frame);
      sizes.disconnect();
      changes.disconnect();
      window.removeEventListener("resize", soon);
      window.acta.web.place(key, null);
      setTimeout(moveToasts);
    };
  }, [key, applied]);

  return (
    <div
      ref={box}
      className="x-slot"
      role="document"
      data-web={key}
      data-autofocus
      // biome-ignore lint/a11y/noNoninteractiveTabindex: the way into the web page with the keyboard
      tabIndex={0}
      aria-label={label}
      onFocus={() => enterWeb(key)}
      onKeyDown={(e) => {
        // The window came back with the focus on it, and the user types.
        if (e.ctrlKey || e.altKey || e.metaKey || e.key === "Tab" || /^F\d/.test(e.key)) return;
        window.acta.web.focus(key);
      }}
    >
      {cover && <p>{cover === "drag" ? t("layout.webview_hidden") : hidden}</p>}
    </div>
  );
}
