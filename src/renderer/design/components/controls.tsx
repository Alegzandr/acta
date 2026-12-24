import type { LucideIcon } from "lucide-react";
import { ChevronDown, X } from "lucide-react";
import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode } from "react";
import { useEffect, useState } from "react";

/** Every icon of the app: Lucide, 16 (14 for glyphs), a 1px stroke at 16. */
export function Icon({ of: Glyph, size = 16 }: { of: LucideIcon; size?: 14 | 16 }) {
  return <Glyph size={size} strokeWidth={1.5} aria-hidden />;
}

/**
 * A tooltip is two attributes on any element, read by the one TooltipLayer:
 * no wrapper, no listener and no state per control.
 */
export function tip(text: string, keys?: string) {
  return { "data-tip": text, "data-tip-keys": keys };
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost" | "danger";
  icon?: LucideIcon;
  /** In a bar, a card header or a row. */
  compact?: boolean;
};

export function Button({ variant = "secondary", icon, compact, children, ...rest }: ButtonProps) {
  return (
    <button type="button" className="a-button" data-variant={variant} data-compact={compact || undefined} {...rest}>
      {icon && <Icon of={icon} />}
      {children}
    </button>
  );
}

type IconButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> & {
  icon: LucideIcon;
  label: string;
  keys?: string;
  compact?: boolean;
  /** For a toggle; leave out for a plain action. */
  pressed?: boolean;
};

export function IconButton({ icon, label, keys, compact, pressed, ...rest }: IconButtonProps) {
  return (
    <button
      type="button"
      className="a-icon-button"
      aria-label={label}
      aria-pressed={pressed}
      data-compact={compact || undefined}
      {...tip(label, keys)}
      {...rest}
    >
      <Icon of={icon} />
    </button>
  );
}

/** `keys` as the keymap prints them: "Ctrl K", "⌘ K". */
export function Kbd({ keys }: { keys: string }) {
  return (
    <span className="a-kbd">
      {keys.split(" ").map((key) => (
        <kbd key={key}>{key}</kbd>
      ))}
    </span>
  );
}

type FilterProps = {
  label: string;
  /** The chosen value, absent at the default. */
  value?: string;
  clearLabel: string;
  onOpen: () => void;
  onClear: () => void;
};

/** "Kind" at rest, "Kind: Memories" and its own clear once set. */
export function Filter({ label, value, clearLabel, onOpen, onClear }: FilterProps) {
  return (
    <span className="a-chip-group">
      <button
        type="button"
        className="a-chip"
        data-set={value ? "" : undefined}
        aria-haspopup="menu"
        onClick={onOpen}
        onKeyDown={(e) => value && e.key === "Backspace" && onClear()}
      >
        {value ? `${label}: ${value}` : label}
        <Icon of={ChevronDown} size={14} />
      </button>
      {value && (
        <button type="button" className="a-chip-clear" aria-label={clearLabel} {...tip(clearLabel)} onClick={onClear}>
          <Icon of={X} size={14} />
        </button>
      )}
    </span>
  );
}

type SegmentedProps<T extends string> = {
  label: string;
  value: T;
  options: { value: T; label: string; count?: number }[];
  onChange: (value: T) => void;
};

export function Segmented<T extends string>({ label, value, options, onChange }: SegmentedProps<T>) {
  function move(step: number) {
    const at = options.findIndex((o) => o.value === value);
    const next = options[(at + step + options.length) % options.length];
    if (next) onChange(next.value);
  }
  return (
    <div
      className="a-segmented"
      role="radiogroup"
      aria-label={label}
      onKeyDown={(e) => {
        const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
        if (step === 0) return;
        e.preventDefault();
        move(step);
        const chips = [...e.currentTarget.querySelectorAll<HTMLElement>("[role=radio]")];
        const at = chips.indexOf(document.activeElement as HTMLElement);
        chips[(at + step + chips.length) % chips.length]?.focus();
      }}
    >
      {options.map((option) => (
        // biome-ignore lint/a11y/useSemanticElements: a radio input cannot hold its label and count
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={option.value === value}
          tabIndex={option.value === value ? 0 : -1}
          className="a-segment"
          onClick={() => onChange(option.value)}
        >
          {option.label}
          {option.count !== undefined && <span className="a-segment-count a-num">{option.count}</span>}
        </button>
      ))}
    </div>
  );
}

type FieldProps = InputHTMLAttributes<HTMLInputElement> & { icon?: LucideIcon; invalid?: boolean };

export function TextField({ icon, invalid, ...rest }: FieldProps) {
  return (
    <label className="a-field" data-invalid={invalid || undefined}>
      {icon && <Icon of={icon} />}
      <input type="text" spellCheck={false} aria-invalid={invalid || undefined} {...rest} />
    </label>
  );
}

export function Switch({ on, label, onChange }: { on: boolean; label: string; onChange: (on: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      className="a-switch"
      aria-checked={on}
      aria-label={label}
      onClick={() => onChange(!on)}
    />
  );
}

const TIP_DELAY_MS = 500;

type Tip = { text: string; keys?: string; left: number; top?: number; bottom?: number };

/** Mounted once, at the root of the window. */
export function TooltipLayer(): ReactNode {
  const [shown, setShown] = useState<Tip | null>(null);

  useEffect(() => {
    let timer = 0;
    let current: Element | null = null;

    function hide() {
      window.clearTimeout(timer);
      current = null;
      setShown(null);
    }
    function over(event: Event) {
      const target = event.target instanceof Element ? event.target.closest("[data-tip]") : null;
      if (target === current) return;
      hide();
      if (!target) return;
      if (event.type === "focusin" && !target.matches(":focus-visible")) return;
      current = target;
      timer = window.setTimeout(() => {
        const box = target.getBoundingClientRect();
        const below = box.bottom + 48 < window.innerHeight;
        setShown({
          text: target.getAttribute("data-tip") ?? "",
          keys: target.getAttribute("data-tip-keys") ?? undefined,
          left: Math.max(8, Math.min(box.left, window.innerWidth - 328)),
          ...(below ? { top: box.bottom + 4 } : { bottom: window.innerHeight - box.top + 4 }),
        });
      }, TIP_DELAY_MS);
    }

    document.addEventListener("pointerover", over);
    document.addEventListener("focusin", over);
    document.addEventListener("pointerdown", hide, true);
    document.addEventListener("keydown", hide, true);
    document.addEventListener("scroll", hide, true);
    window.addEventListener("blur", hide);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("pointerover", over);
      document.removeEventListener("focusin", over);
      document.removeEventListener("pointerdown", hide, true);
      document.removeEventListener("keydown", hide, true);
      document.removeEventListener("scroll", hide, true);
      window.removeEventListener("blur", hide);
    };
  }, []);

  if (!shown) return null;
  const { text, keys, ...place } = shown;
  return (
    <div className="a-tooltip" role="tooltip" style={place}>
      <span>{text}</span>
      {keys && <span>{keys}</span>}
    </div>
  );
}
