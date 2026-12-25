/** A memory under its row: read, and corrected in place. */
import { CornerUpRight, History, Pencil, Trash2 } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { shortId } from "../../core/model.ts";
import type { KbReading } from "../../core/store/kb-page.ts";
import { longTime } from "../../shared/i18n/time.ts";
import { useKeyNames } from "../commands/hints.ts";
import { useApp } from "../context.ts";
import { useQuery } from "../data.ts";
import { Button, IconButton } from "../design/index.ts";
import { useLeftDrafts } from "../drafts.ts";
import { authorInline } from "../format.ts";
import { returnFocus } from "../list-keys.ts";
import { Markdown } from "../markdown.tsx";
import { useSeen } from "../record/page-parts.tsx";
import { useTicks } from "../record/ticks.ts";
import { EntryEditor } from "./editor.tsx";
import type { EntryCommands } from "./menu.ts";
import { noticeOf, reasonsOf } from "./model.ts";
import { EntryNoticeBar, useAround } from "./reader.tsx";
import "./knowledge.css";

interface Props {
  id: number;
  live: boolean;
  commands: EntryCommands;
  editing: { quiet: boolean } | null;
  onEdit(on: { quiet: boolean } | null): void;
  onHistory(): void;
  onDelete(): void;
  /** An entry in its page: this one, or one that its notice names. */
  onOpen(id: number): void;
}

export function Unfolded(props: Props) {
  const { data, error } = useQuery("kb.reading", { id: props.id });
  const { editing, onEdit } = props;
  // Deleted meanwhile: there is nothing left to write.
  useEffect(() => {
    if (error?.code === "not_found" && editing) onEdit(null);
  });
  return data && <Memory {...props} reading={data} />;
}

function Memory(props: Props & { reading: KbReading }) {
  const { reading, live, commands, editing, onEdit, onHistory, onDelete, onOpen } = props;
  const { t, preferences } = useApp();
  const keyName = useKeyNames();
  const { language } = preferences;
  const { entry, history, above } = reading;
  const { id, projectId } = entry;
  const box = useRef<HTMLDivElement>(null);
  const around = useAround(reading);
  const ticks = useTicks(projectId);
  useSeen({ kind: "kb", id }, entry.updatedAt, box);
  useLeftDrafts(shortId("kb", id), projectId, (fields) => {
    if (live && fields.includes("doc") && !editing) onEdit({ quiet: true });
  });

  if (editing) {
    return (
      <div ref={box}>
        <EntryEditor
          compact
          entry={entry}
          actions={commands.actions}
          quiet={editing.quiet}
          onClose={() => {
            returnFocus(box.current);
            onEdit(null);
          }}
        />
      </div>
    );
  }
  const notice = noticeOf(entry, history, reasonsOf([...reading.flags, ...around.flags]), above);
  const written = t("kb.written.memory", {
    author: authorInline(t, entry.createdBy),
    when: longTime(language, entry.createdAt),
  });
  const edited = t("kb.edited.memory", {
    author: authorInline(t, entry.updatedBy),
    when: longTime(language, entry.updatedAt),
  });
  return (
    <div ref={box} className="r-unfolded">
      <p className="r-unfolded-summary">{entry.summary}</p>
      {live && notice && <EntryNoticeBar notice={notice} reading={reading} commands={commands} onShow={onOpen} />}
      <Clamped onOpen={() => onOpen(id)}>
        <Markdown text={entry.body} projectId={projectId} onTick={live ? ticks({ kind: "kb", id }) : undefined} />
      </Clamped>
      <div className="r-unfolded-end">
        <span className="r-aside">{entry.rev > 1 ? `${written}, ${edited}` : written}</span>
        {live && (
          <span className="r-unfolded-actions">
            <IconButton
              compact
              icon={Pencil}
              label={t("common.edit")}
              keys="E"
              onClick={() => onEdit({ quiet: false })}
            />
            <IconButton compact icon={History} label={t("common.history")} keys="H" onClick={onHistory} />
            <IconButton
              compact
              icon={CornerUpRight}
              label={t("kb.move_to")}
              keys="M"
              onClick={() => commands.moveTo(entry)}
            />
            <IconButton compact icon={Trash2} label={t("common.delete")} keys={keyName("Delete")} onClick={onDelete} />
          </span>
        )}
      </div>
    </div>
  );
}

/** Twelve lines at most: a longer one is read in its page. */
function Clamped({ onOpen, children }: { onOpen(): void; children: React.ReactNode }) {
  const { t } = useApp();
  const text = useRef<HTMLDivElement>(null);
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    const box = text.current;
    if (!box?.firstElementChild) return;
    const seen = new ResizeObserver(() => setCut(box.scrollHeight > box.clientHeight + 1));
    seen.observe(box.firstElementChild);
    return () => seen.disconnect();
  }, []);
  return (
    <>
      <div ref={text} className="r-unfolded-text" data-cut={cut || undefined}>
        <div>{children}</div>
      </div>
      {cut && (
        <Button variant="ghost" compact onClick={onOpen}>
          {t("common.open")}
        </Button>
      )}
    </>
  );
}
