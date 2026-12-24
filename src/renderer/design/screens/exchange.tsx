import { Layers } from "lucide-react";
import type { KeyboardEvent, ReactNode } from "react";
import { useRef, useState } from "react";
import { CheckMark, Icon } from "../components/controls";
import { isClosed, type Status, StatusGlyph } from "../components/marks";
import { useStrings } from "../strings";

export type ImportCount = { kind: string; created: number; updated: number; skipped: number };

/** What an import would write, before anything is written. */
export function ImportTable({ counts }: { counts: ImportCount[] }) {
  const t = useStrings();
  const cell = (n: number) => <td data-none={n === 0 || undefined}>{n}</td>;
  return (
    <table className="a-import">
      <thead>
        <tr>
          <td />
          <th scope="col">{t("import.created")}</th>
          <th scope="col">{t("import.updated")}</th>
          <th scope="col">{t("import.skipped")}</th>
        </tr>
      </thead>
      <tbody>
        {counts.map((row) => (
          <tr key={row.kind}>
            <th scope="row">{row.kind}</th>
            {cell(row.created)}
            {cell(row.updated)}
            {cell(row.skipped)}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export type ImportChange = { id: string; title: string /** Absent for an epic. */; status?: Status; what: string };

export function ImportChanges({ changes, elsewhere }: { changes: ImportChange[]; elsewhere?: string }) {
  return (
    <ul className="a-changes">
      {changes.map((change) => (
        <li key={change.id}>
          {change.status ? <StatusGlyph status={change.status} /> : <Icon of={Layers} size={14} />}
          <div>
            <span className="a-changes-id">{change.id}</span> {change.title}
            <p>{change.what}</p>
          </div>
        </li>
      ))}
      {elsewhere && <li data-elsewhere>{elsewhere}</li>}
    </ul>
  );
}

export type PickRow = {
  id: string;
  title: string;
  /** Absent for an epic, whose box stands for its topics. */
  status?: Status;
  inEpic?: boolean;
  checked: boolean | "mixed";
};

/** Topics to hand over. One stop for Tab: arrows move, Space ticks. */
export function PickTree({
  label,
  rows,
  onToggle,
}: {
  label: string;
  rows: PickRow[];
  onToggle: (id: string) => void;
}) {
  const [cursor, setCursor] = useState(0);
  const box = useRef<HTMLDivElement>(null);

  function onKeyDown(e: KeyboardEvent) {
    const last = rows.length - 1;
    const row = rows[cursor];
    const next = { ArrowDown: cursor + 1, ArrowUp: cursor - 1, Home: 0, End: last }[e.key];
    if (next !== undefined) {
      const at = Math.max(0, Math.min(last, next));
      setCursor(at);
      box.current?.children[at]?.scrollIntoView({ block: "nearest" });
    } else if (e.key === " " && row) {
      onToggle(row.id);
    } else {
      return;
    }
    e.preventDefault();
  }

  return (
    <div
      ref={box}
      className="a-picks"
      role="tree"
      aria-multiselectable
      aria-label={label}
      aria-activedescendant={rows[cursor] && `a-pick-${rows[cursor].id}`}
      tabIndex={0}
      data-autofocus
      onKeyDown={onKeyDown}
    >
      {rows.map((row, i) => (
        // biome-ignore lint/a11y/useKeyWithClickEvents: the keys are the tree's, rows are never focused
        // biome-ignore lint/a11y/useFocusableInteractive: as above
        <div
          key={row.id}
          id={`a-pick-${row.id}`}
          role="treeitem"
          className="a-pick"
          aria-level={row.inEpic ? 2 : 1}
          aria-checked={row.checked}
          data-cursor={i === cursor || undefined}
          data-epic={row.status ? undefined : ""}
          data-closed={(row.status && isClosed(row.status)) || undefined}
          onClick={() => {
            setCursor(i);
            onToggle(row.id);
          }}
        >
          <CheckMark checked={row.checked} />
          {row.status && <StatusGlyph status={row.status} />}
          <span className="a-truncate">{row.title}</span>
        </div>
      ))}
    </div>
  );
}

export type PickOneRow = { id: string; title: string; detail?: string; end?: string };

/** One of a list: arrows choose, as a click does. Nothing is chosen at first. */
export function PickOne({
  label,
  rows,
  value,
  onChange,
}: {
  label: string;
  rows: PickOneRow[];
  value: string | null;
  onChange: (id: string) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const at = rows.findIndex(({ id }) => id === value);

  function onKeyDown(e: KeyboardEvent) {
    const last = rows.length - 1;
    const next = { ArrowDown: at + 1, ArrowUp: Math.max(0, at - 1), Home: 0, End: last, " ": Math.max(0, at) }[e.key];
    const row = next !== undefined && rows[Math.min(last, next)];
    if (!row) return;
    e.preventDefault();
    onChange(row.id);
    box.current?.children[rows.indexOf(row)]?.scrollIntoView({ block: "nearest" });
  }

  return (
    <div
      ref={box}
      className="a-picks"
      role="listbox"
      aria-label={label}
      aria-activedescendant={at >= 0 ? `a-pick-one-${at}` : undefined}
      tabIndex={0}
      onKeyDown={onKeyDown}
    >
      {rows.map((row, i) => (
        // biome-ignore lint/a11y/useKeyWithClickEvents: the keys are the list's, rows are never focused
        // biome-ignore lint/a11y/useFocusableInteractive: as above
        <div
          key={row.id}
          id={`a-pick-one-${i}`}
          role="option"
          className="a-pick a-num"
          aria-selected={i === at}
          onClick={() => onChange(row.id)}
        >
          <span className="a-truncate">{row.title}</span>
          <span className="a-pick-detail a-truncate">{row.detail}</span>
          <span className="a-pick-end">{row.end}</span>
        </div>
      ))}
    </div>
  );
}

type UpdateWindowProps = {
  mark: string;
  status: ReactNode;
  /** 0 to 1, absent while nothing can be measured. */
  progress?: number;
};

/** The small window shown while an update is applied before Acta opens. */
export function UpdateWindow({ mark, status, progress }: UpdateWindowProps) {
  const percent = progress === undefined ? undefined : Math.round(progress * 100);
  return (
    <main className="a-update">
      <div className="a-update-name">
        <img src={mark} alt="" width={24} height={24} />
        Acta
      </div>
      <div className="a-update-status" role="status">
        {status}
        {percent !== undefined && <span className="a-num">{percent} %</span>}
      </div>
      {percent !== undefined && <progress max={100} value={percent} />}
    </main>
  );
}
