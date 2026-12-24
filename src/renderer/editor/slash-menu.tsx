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
  /** The `/`, on the screen. */
  at: { left: number; top: number; bottom: number };
  /** The text, which says to a screen reader what is chosen. */
  field: HTMLElement;
  onActive(index: number): void;
  onPick(index: number): void;
}

const GAP = 4;
const EDGE = 8;

export function SlashMenu({ label, items, active, at, field, onActive, onPick }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState({ left: 0, top: 0 });
  // biome-ignore lint/correctness/useExhaustiveDependencies: fewer items take less room
  useLayoutEffect(() => {
    if (!box.current) return;
    const { width, height } = box.current.getBoundingClientRect();
    const below = at.bottom + GAP;
    const top = below + height > innerHeight - EDGE ? at.top - GAP - height : below;
    setPlace({ left: Math.max(EDGE, Math.min(at.left, innerWidth - EDGE - width)), top: Math.max(EDGE, top) });
  }, [at.left, at.top, at.bottom, items.length]);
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
