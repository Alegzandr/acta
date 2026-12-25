import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useFadeOut } from "../design/leaving.ts";

/** Where a popover hangs: the box of what it speaks of. */
export type Anchor = Pick<DOMRect, "left" | "top" | "bottom">;

interface Props {
  label: string;
  at: Anchor;
  width: number;
  onClose(): void;
  children: ReactNode;
}

const EDGE = 8;
const GAP = 4;

/** A small floating form. Esc and a press outside close it, and the focus goes back where it was. */
export function Popover({ label, at, width, onClose, children }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState({ left: 0, top: 0 });
  useFadeOut(box, "md-popover");
  const close = useRef(onClose);
  close.current = onClose;

  useLayoutEffect(() => {
    const height = box.current?.offsetHeight ?? 0;
    const below = at.bottom + GAP + height <= window.innerHeight - EDGE;
    setPlace({
      left: Math.max(EDGE, Math.min(at.left, window.innerWidth - EDGE - width)),
      top: Math.max(EDGE, below ? at.bottom + GAP : at.top - GAP - height),
    });
  }, [at, width]);

  useEffect(() => {
    const before = document.activeElement;
    const first = box.current?.querySelector<HTMLElement>("[data-autofocus]");
    (first ?? box.current?.querySelector<HTMLElement>("input, button"))?.focus();
    const outside = (event: PointerEvent) => {
      if (!(event.target instanceof Node) || !box.current?.contains(event.target)) close.current();
    };
    document.addEventListener("pointerdown", outside, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      if (before instanceof HTMLElement) before.focus();
    };
  }, []);

  return (
    <div
      ref={box}
      role="dialog"
      aria-label={label}
      className="md-popover a-overlay"
      style={{ ...place, width }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key !== "Escape") return;
        // Over a dialog, Esc closes this alone.
        event.preventDefault();
        onClose();
      }}
    >
      {children}
    </div>
  );
}
