import { ChevronLeft, ChevronRight } from "lucide-react";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import type { IsoDate } from "../../core/date.ts";
import { useApp } from "../context.ts";
import { Button, DueText, FieldNote, IconButton, TextField } from "../design/index.ts";
import { today as dayNow, due } from "../format.ts";
import { type Anchor, Popover } from "../markdown/popover.tsx";
import { firstOf, monthGrid, moveCursor, preview, turn } from "./date-model.ts";

interface Props {
  label: string;
  at: Anchor;
  current: IsoDate | null;
  /** Null clears it. Never called with the date it has. */
  onPick(day: IsoDate | null): void;
  onClose(): void;
}

const WIDTH = 250;
const localDate = (day: IsoDate) => new Date(`${day}T00:00:00`);

/** The one date control: typed in words or numbers, or chosen in the month. */
export function DatePicker({ label, at, current, onPick, onClose }: Props) {
  const { t, preferences } = useApp();
  const { language } = preferences;
  const today = dayNow();
  const home = current ?? today;
  const [input, setInput] = useState("");
  const [refused, setRefused] = useState(false);
  const [month, setMonth] = useState(firstOf(home));
  const [cursor, setCursor] = useState(home);
  const field = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  /** The keyboard is in the grid: the focus follows the cursor. */
  const inGrid = useRef(false);

  const typed = preview(input, today);
  const selected = typed.kind === "day" ? typed.day : current;
  const finish = (day: IsoDate | null) => {
    if (day !== current) onPick(day);
    onClose();
  };
  const go = (day: IsoDate) => {
    inGrid.current = true;
    setCursor(day);
    setMonth(firstOf(day));
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: the focus follows the cursor and the month
  useEffect(() => {
    if (inGrid.current) grid.current?.querySelector<HTMLElement>("[data-cursor]")?.focus();
  }, [cursor, month]);

  const onInputKey = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      const day = selected ?? today;
      go(day);
      grid.current?.querySelector<HTMLElement>(`[data-day="${day}"]`)?.focus();
    } else if (e.key === "Enter" && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if (typed.kind === "day") finish(typed.day);
      else if (typed.kind === "empty") onClose();
      else setRefused(true);
    }
  };
  const onGridKey = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      if (current) finish(null);
      return;
    }
    const next = moveCursor(cursor, e, today);
    if (next === null) return;
    e.preventDefault();
    if (next === "input") {
      inGrid.current = false;
      field.current?.querySelector("input")?.focus();
    } else go(next);
  };
  const names = (options: Intl.DateTimeFormatOptions, day: IsoDate) => {
    const text = new Intl.DateTimeFormat(language === "en" ? "en-GB" : language, options).format(localDate(day));
    return text.charAt(0).toUpperCase() + text.slice(1);
  };
  const shown = typed.kind === "day" ? typed.day : typed.kind === "empty" ? current : null;
  const phrase = shown && due(t, language, shown);
  const problem = typed.kind === "invalid" || typed.kind === "range" ? t(`due.picker.${typed.kind}`) : null;
  const days = monthGrid(month);

  return (
    <Popover label={label} at={at} width={WIDTH} onClose={onClose}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the keys are those of the field inside */}
      <div ref={field} onKeyDown={onInputKey}>
        <TextField
          data-autofocus
          aria-label={label}
          placeholder={t("due.picker.placeholder")}
          value={input}
          invalid={refused}
          onFocus={() => {
            inGrid.current = false;
          }}
          onChange={(e) => {
            const next = preview(e.target.value, today);
            setInput(e.target.value);
            setRefused(false);
            // A prefix that was a date does not leave its month behind.
            if (next.kind === "day") setMonth(firstOf(next.day));
            else if (next.kind !== "empty") setMonth(firstOf(home));
          }}
        />
      </div>
      <div className="a-date-preview">
        {problem ? (
          <FieldNote tone={refused ? "danger" : undefined}>{problem}</FieldNote>
        ) : shown ? (
          <>
            <span>{names({ dateStyle: "full" }, shown)}</span>
            {phrase && <DueText due={{ ...phrase, tooltip: undefined }} />}
          </>
        ) : (
          <span className="a-quiet">{t("due.picker.none")}</span>
        )}
      </div>
      <div>
        <div className="a-date-month">
          <span>{names({ month: "long", year: "numeric" }, month)}</span>
          <IconButton
            icon={ChevronLeft}
            compact
            tabIndex={-1}
            label={t("due.picker.prev")}
            keys="PageUp"
            onClick={() => setMonth(turn(month, -1))}
          />
          <IconButton
            icon={ChevronRight}
            compact
            tabIndex={-1}
            label={t("due.picker.next")}
            keys="PageDown"
            onClick={() => setMonth(turn(month, 1))}
          />
        </div>
        {/* biome-ignore lint/a11y/useSemanticElements: days are buttons, laid out as a calendar */}
        <div ref={grid} className="a-date-grid" role="group" aria-label={label} onKeyDown={onGridKey}>
          {days.slice(0, 7).map((day) => (
            <span key={day} className="a-date-weekday" aria-hidden>
              {names({ weekday: "short" }, day)}
            </span>
          ))}
          {days.map((day) => (
            <button
              key={day}
              type="button"
              className="a-date-day a-num"
              data-day={day}
              data-cursor={day === cursor || undefined}
              data-today={day === today || undefined}
              data-outside={firstOf(day) !== month || undefined}
              aria-pressed={day === selected}
              aria-label={names({ dateStyle: "full" }, day)}
              tabIndex={day === cursor ? 0 : -1}
              onClick={() => finish(day)}
            >
              {Number(day.slice(8))}
            </button>
          ))}
        </div>
      </div>
      {current && (
        <div>
          <Button variant="ghost" compact onClick={() => finish(null)}>
            {t("common.clear")}
          </Button>
        </div>
      )}
    </Popover>
  );
}
