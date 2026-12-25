/** The menu a `/` opens under it. The text keeps the caret and the keys: the editor passes on those that are for the menu. */
import type { LucideIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Icon } from "../design/components/controls";

export interface SlashItem {
  id: string;
  label: string;
  icon: LucideIcon;
  keys?: string | undefined;
}

interface Props {
  label: string;
  items: SlashItem[];
  active: number;
  /** Where the `/` is on the screen now. */
  at(): { left: number; top: number; bottom: number } | null;
  /** The text, which says to a screen reader what is chosen. */
  field: HTMLElement;
  onActive(index: number): void;
  onPick(index: number): void;
  /** The `/` was scrolled out of sight. */
  onGone(): void;
}

const GAP = 4;
const EDGE = 8;

export function SlashMenu({ label, items, active, at, field, onActive, onPick, onGone }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState({ left: 0, top: 0 });
  const follow = () => {
    const sign = at();
    if (!box.current || !sign) return;
    const { width, height } = box.current.getBoundingClientRect();
    const below = sign.bottom + GAP;
    const top = Math.max(EDGE, below + height > innerHeight - EDGE ? sign.top - GAP - height : below);
    const left = Math.max(EDGE, Math.min(sign.left, innerWidth - EDGE - width));
    setPlace((last) => (last.left === left && last.top === top ? last : { left, top }));
  };
  // Fewer items take less room, and the text may have moved.
  useLayoutEffect(follow);
  const now = useRef({ at, follow, onGone });
  now.current = { at, follow, onGone };
  useEffect(() => {
    const moved = (event: Event) => {
      // The list scrolls too.
      if (event.target === box.current) return;
      const sign = now.current.at();
      const under = sign ? document.elementsFromPoint(sign.left + 1, (sign.top + sign.bottom) / 2) : [];
      // The text may have moved under the menu.
      const seen = under.find((element) => !box.current?.contains(element));
      if (seen && field.contains(seen)) now.current.follow();
      else now.current.onGone();
    };
    document.addEventListener("scroll", moved, { capture: true, passive: true });
    window.addEventListener("resize", moved);
    return () => {
      document.removeEventListener("scroll", moved, { capture: true });
      window.removeEventListener("resize", moved);
    };
  }, [field]);
  useEffect(() => {
    field.setAttribute("aria-controls", "ed-slash");
    return () => {
      field.removeAttribute("aria-controls");
      field.removeAttribute("aria-activedescendant");
    };
  }, [field]);
  useEffect(() => {
    field.setAttribute("aria-activedescendant", `ed-slash-${active}`);
    box.current?.children[active]?.scrollIntoView({ block: "nearest" });
  }, [field, active]);

  return (
    <div ref={box} id="ed-slash" className="a-menu a-overlay" role="listbox" aria-label={label} style={place}>
      {items.map(({ id, label: name, icon, keys }, index) => (
        <div
          key={id}
          id={`ed-slash-${index}`}
          className="a-menu-item ed-slash-item"
          role="option"
          aria-selected={index === active}
          tabIndex={-1}
          onPointerMove={() => onActive(index)}
          // The text keeps the focus.
          onMouseDown={(event) => {
            event.preventDefault();
            if (event.button === 0) onPick(index);
          }}
        >
          <span className="a-menu-lead">
            <Icon of={icon} />
          </span>
          <span className="a-menu-label">{name}</span>
          {keys && <span className="a-menu-keys">{keys}</span>}
        </div>
      ))}
    </div>
  );
}
