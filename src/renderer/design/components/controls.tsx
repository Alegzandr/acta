import type { LucideIcon } from "lucide-react";
import { Check, ChevronDown, Eye, EyeOff, Minus, TriangleAlert, X } from "lucide-react";
import type { ComponentProps, InputHTMLAttributes, ReactNode, TextareaHTMLAttributes } from "react";
import { useEffect, useState } from "react";
import { useStrings } from "../strings";

/** Every icon of the app: Lucide, 16, or 18 in the sidebar. */
export function Icon({ of: Glyph, size = 16 }: { of: LucideIcon; size?: 16 | 18 }) {
  return <Glyph size={size} strokeWidth={1.5} aria-hidden />;
}

/**
 * A tooltip is two attributes on any element, read by the one TooltipLayer:
 * no wrapper, no listener and no state per control.
 */
export function tip(text: string, keys?: string) {
  return { "data-tip": text, "data-tip-keys": keys };
}

type ButtonProps = ComponentProps<"button"> & {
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

type IconButtonProps = Omit<ComponentProps<"button">, "children"> & {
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
  /** With the chip itself, for a menu to hang from. */
  onOpen: (at: HTMLElement) => void;
  onClear: () => void;
};

/** "Kind" at rest, "Kind: Memories" and its own clear once set. */
export function Filter({ label, value, clearLabel, onOpen, onClear }: FilterProps) {
  const t = useStrings();
  return (
    <span className="a-chip-group">
      <button
        type="button"
        className="a-chip"
        data-set={value ? "" : undefined}
        aria-haspopup="menu"
        onClick={(e) => onOpen(e.currentTarget)}
        onKeyDown={(e) => value && e.key === "Backspace" && onClear()}
      >
        {value ? t("common.pair", { label, value }) : label}
        <Icon of={ChevronDown} />
      </button>
      {value && (
        <button type="button" className="a-chip-clear" aria-label={clearLabel} {...tip(clearLabel)} onClick={onClear}>
          <Icon of={X} />
        </button>
      )}
    </span>
  );
}

/** One filter set from elsewhere, in the place of the others until it is cleared. */
export function Chip({ label, clearLabel, onClear }: { label: string; clearLabel: string; onClear: () => void }) {
  return (
    <span className="a-chip-group">
      <span className="a-chip" data-set="">
        {label}
      </span>
      <button type="button" className="a-chip-clear" aria-label={clearLabel} {...tip(clearLabel)} onClick={onClear}>
        <Icon of={X} />
      </button>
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
          {!!option.count && <span className="a-segment-count a-num">{option.count}</span>}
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

export function TextArea(props: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <label className="a-field" data-long>
      <textarea spellCheck={false} {...props} />
    </label>
  );
}

/** The name of a field, above it. The field keeps its own aria-label. */
export function Labelled({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="a-labelled">
      <span aria-hidden>{label}</span>
      {children}
    </div>
  );
}

/** A password or a passphrase: masked, with one button to read it back. */
export function SecretField({ label, invalid, ...rest }: Omit<FieldProps, "icon" | "type"> & { label: string }) {
  const t = useStrings();
  const [shown, setShown] = useState(false);
  return (
    <span className="a-field" data-invalid={invalid || undefined}>
      <input
        aria-label={label}
        autoComplete="off"
        spellCheck={false}
        aria-invalid={invalid || undefined}
        {...rest}
        type={shown ? "text" : "password"}
      />
      <IconButton
        icon={shown ? EyeOff : Eye}
        compact
        label={t(shown ? "vault.hide" : "vault.reveal")}
        onClick={() => setShown(!shown)}
      />
    </span>
  );
}

/** The line under a field: a hint, or what is wrong with it. */
export function FieldNote({ tone, children }: { tone?: "warning" | "danger"; children: ReactNode }) {
  return (
    <p className="a-field-note" data-tone={tone} role={tone === "danger" ? "alert" : undefined}>
      {tone === "danger" && <Icon of={TriangleAlert} />}
      <span>{children}</span>
    </p>
  );
}

type CheckboxProps = {
  /** `mixed`: some of what it stands for is ticked. */
  checked: boolean | "mixed";
  children: ReactNode;
  onChange: (checked: boolean) => void;
};

export function Checkbox({ checked, children, onChange, ...rest }: CheckboxProps) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: a native box cannot be drawn as the design's without hiding it
    <button
      type="button"
      role="checkbox"
      className="a-checkbox"
      aria-checked={checked}
      onClick={() => onChange(checked !== true)}
      {...rest}
    >
      <CheckMark checked={checked} />
      <span>{children}</span>
    </button>
  );
}

/** The box alone, for a row that is itself the control. */
export function CheckMark({ checked }: { checked: boolean | "mixed" }) {
  return (
    <span className="a-checkmark" data-on={checked !== false || undefined} aria-hidden>
      {checked !== false && <Icon of={checked === "mixed" ? Minus : Check} />}
    </span>
  );
}

/** A value picked from a menu the caller opens. */
export function Select({ label, value, onOpen }: { label: string; value: string; onOpen: (at: HTMLElement) => void }) {
  const t = useStrings();
  return (
    <button
      type="button"
      className="a-field a-select"
      aria-haspopup="menu"
      aria-label={t("common.pair", { label, value })}
      onClick={(e) => onOpen(e.currentTarget)}
    >
      <span className="a-truncate">{value}</span>
      <Icon of={ChevronDown} />
    </button>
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
/** From a button to the next along a bar, there is no wait again. Rows keep it: a tip would cover the next one. */
const TIP_NEXT_MS = 300;

type Tip = { text: string; keys?: string; left: number; top?: number; bottom?: number };

/** Its text is there, and whole: a tip would only repeat it over what is below. */
export function saysItself(target: Element): boolean {
  if (target.hasAttribute("data-tip-keys") || !(target instanceof HTMLElement)) return false;
  if (target.innerText?.trim() !== target.dataset.tip) return false;
  // An inline text has no width of its own: what cuts it is around it.
  const boxes = [target, target.closest(".a-truncate"), ...target.querySelectorAll(".a-truncate")];
  return boxes.every((box) => !box || box.scrollWidth <= box.clientWidth);
}

/** Mounted once, at the root of the window. */
export function TooltipLayer(): ReactNode {
  const [shown, setShown] = useState<Tip | null>(null);

  useEffect(() => {
    let timer = 0;
    let current: Element | null = null;
    let isShown = false;
    let leftAt = Number.NEGATIVE_INFINITY;

    function hide() {
      window.clearTimeout(timer);
      isShown = false;
      current = null;
      setShown(null);
    }
    function over(event: Event) {
      const target = event.target instanceof Element ? event.target.closest("[data-tip]") : null;
      if (target === current) return;
      if (isShown) leftAt = event.timeStamp;
      hide();
      if (!target) return;
      if (event.type === "focusin" && !target.matches(":focus-visible")) return;
      if (saysItself(target)) return;
      current = target;
      const isNext = target.matches("button, [role=tab]") && event.timeStamp - leftAt < TIP_NEXT_MS;
      const show = () => {
        const box = target.getBoundingClientRect();
        // A web page would cover it.
        const covered = [...document.querySelectorAll("[data-web]")].some((page) => {
          const { left, right, top, bottom } = page.getBoundingClientRect();
          return left < box.left + 320 && right > box.left && top < box.bottom + 48 && bottom > box.bottom;
        });
        const below = !covered && box.bottom + 48 < window.innerHeight;
        isShown = true;
        setShown({
          text: target.getAttribute("data-tip") ?? "",
          keys: target.getAttribute("data-tip-keys") ?? undefined,
          left: Math.max(8, Math.min(box.left, window.innerWidth - 328)),
          ...(below ? { top: box.bottom + 4 } : { bottom: window.innerHeight - box.top + 4 }),
        });
      };
      if (isNext) show();
      else timer = window.setTimeout(show, TIP_DELAY_MS);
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

  return shown && <Tooltip {...shown} />;
}

function Tooltip({ text, keys, ...place }: Tip) {
  return (
    <div className="a-tooltip" role="tooltip" style={place}>
      <span>{text}</span>
      {keys && <span>{keys}</span>}
    </div>
  );
}
