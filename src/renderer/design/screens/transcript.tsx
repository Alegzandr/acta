import { Check, Circle, Copy, FileText } from "lucide-react";
import type { ReactNode } from "react";
import { useState } from "react";
import { Button, Icon, IconButton } from "../components/controls";
import { Badge } from "../components/marks";
import { Column, Item, Page, Region } from "../components/page";
import { useStrings } from "../strings";

export type TranscriptLine = {
  /** Its place in the text, from 0. */
  id: number;
  /** "14:05", in the shortest form that holds the last time. */
  time?: string;
  /** Only when it changes from the line above. */
  speaker?: string;
  text: string;
};

/** The words are what is read: who and when stay quiet. */
export function TranscriptRow({ line, timed }: { line: TranscriptLine; timed: boolean }) {
  return (
    <div
      className="a-line"
      data-row={line.id}
      data-timed={timed || undefined}
      data-turn={line.speaker ? "" : undefined}
    >
      {timed && <span className="a-line-time">{line.time}</span>}
      <span className="a-line-speaker a-truncate" title={line.speaker}>
        {line.speaker}
      </span>
      <p>{line.text}</p>
    </div>
  );
}

type TranscriptPageProps = {
  head: ReactNode;
  /** Find in the text, in its header. */
  find?: ReactNode;
  /** TranscriptRow, virtualised by the app: a transcript can have 20,000. */
  children: ReactNode;
  side: ReactNode;
};

export function TranscriptPage({ head, find, children, side }: TranscriptPageProps) {
  const t = useStrings();
  return (
    <Page head={head}>
      <div className="a-columns a-transcript">
        <Column scroll className="a-transcript-side">
          {side}
        </Column>
        <Column className="a-transcript-text">
          <Region title={t("trash.kind_transcript")} end={find}>
            <div className="a-lines">{children}</div>
          </Region>
        </Column>
      </div>
    </Page>
  );
}

type OutcomeProps = {
  /** "Processed Monday by Claude Code"; absent while it is not. */
  processed?: string;
  command: string;
  onCopy: () => void;
  /** Item rows: what came out of it. */
  children?: ReactNode;
};

/** What became of a transcript, or the command that makes something of it. */
export function TranscriptOutcome({ processed, command, onCopy, children }: OutcomeProps) {
  const t = useStrings();
  return (
    <Region title={t("settings.claude")}>
      {processed ? (
        <>
          <p className="a-outcome" data-done>
            <Icon of={Check} />
            {processed}
          </p>
          {children ? (
            <div className="a-items">{children}</div>
          ) : (
            <p className="a-quiet">{t("transcript.nothing_filed")}</p>
          )}
        </>
      ) : (
        <>
          <p className="a-outcome">
            <Icon of={Circle} />
            {t("transcript.not_processed")}
          </p>
          <div className="a-command">
            <code className="a-truncate">{command}</code>
            <IconButton icon={Copy} compact label={t("ready.copy_command")} keys="C" onClick={onCopy} />
          </div>
        </>
      )}
    </Region>
  );
}

export type TranscriptItem = { id: string; title: string; from?: string; date: string; processed: boolean };

type TranscriptsProps = { items: TranscriptItem[]; end?: ReactNode; onOpen: (id: string) => void };

/** The section of a topic or an epic, drawn only while it has some. */
export function Transcripts({ items, end, onOpen }: TranscriptsProps) {
  const t = useStrings();
  return (
    <Region title={t("transcript.section")} fold="transcripts" count={items.length} end={end}>
      <div className="a-items">
        {items.map((item) => (
          <Item
            key={item.id}
            icon={FileText}
            text={item.title}
            detail={item.from ? `${item.from}, ${item.date}` : item.date}
            end={!item.processed && <Badge tone="accent">{t("transcript.chip_to_process")}</Badge>}
            onOpen={() => onOpen(item.id)}
          />
        ))}
      </div>
    </Region>
  );
}

type DropZoneProps = { hint: string; choose: string; onChoose: () => void; onDrop: (files: FileList) => void };

/** Where a file is dropped or a text pasted, before there is one. */
export function DropZone({ hint, choose, onChoose, onDrop }: DropZoneProps) {
  const [over, setOver] = useState(false);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: a drop is a pointer's shortcut for the button inside
    <div
      className="a-drop"
      data-over={over || undefined}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        onDrop(e.dataTransfer.files);
      }}
    >
      <p>{hint}</p>
      <Button onClick={onChoose}>{choose}</Button>
    </div>
  );
}

type PreviewProps = { name?: string; lines: string[]; count: string; replace: ReactNode };

/** The first lines of what was read, to see that it is the right text. */
export function TextPreview({ name, lines, count, replace }: PreviewProps) {
  return (
    <div className="a-preview">
      <pre>{lines.join("\n")}</pre>
      <div className="a-preview-foot">
        <span className="a-truncate">{name}</span>
        <span className="a-num">{count}</span>
        {replace}
      </div>
    </div>
  );
}
