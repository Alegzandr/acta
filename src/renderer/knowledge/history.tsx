/** The revisions of an entry, and what each says or changed. */
import { History } from "lucide-react";
import { useMemo, useState } from "react";
import { type KbEntry, type KbRevisionSummary, shortId } from "../../core/model.ts";
import { clockTime, compactTime, dateText } from "../../shared/i18n/time.ts";
import { useCommands } from "../commands/use-commands.ts";
import { useApp } from "../context.ts";
import { useQuery } from "../data.ts";
import { AuthorMark, Button, Code, DiffLine, Item, Notice, Segmented, tip } from "../design/index.ts";
import { authorInline, authorName } from "../format.ts";
import { useRowKeys } from "../list-keys.ts";
import { Markdown } from "../markdown.tsx";
import { usePane } from "../pane.ts";
import type { KbActions } from "./actions.ts";
import { changeText, lineDiff, restorable, sessionText, sessionTopic } from "./model.ts";

interface Props {
  entry: KbEntry;
  history: KbRevisionSummary[];
  /** The topics of the sessions running now, and the branches that need no saying. */
  sessions: Record<string, string>;
  defaults: string[];
  actions: KbActions;
  onClose(): void;
}

const SHOWN = 200;

export function EntryHistory({ entry, history, sessions, defaults, actions, onClose }: Props) {
  const { t, preferences } = useApp();
  const { language } = preferences;
  const [chosen, setChosen] = useState(history[0]?.rev ?? entry.rev);
  const [as, setAs] = useState<"text" | "changes">("changes");
  const [all, setAll] = useState(false);
  useRowKeys();
  const imports = useQuery("imports.ofRevisions", { id: entry.id }).data ?? {};
  const at = history.find(({ rev }) => rev === chosen);
  const pane = usePane();
  const restore =
    at && at.rev !== entry.rev && restorable(at)
      ? () => {
          void actions.restore(entry, at.rev, day(at.createdAt));
          onClose();
        }
      : null;
  useCommands(restore ? { "kb.restore": { run: restore } } : {}, pane.scope);
  const day = (time: number) => t("time.datetime", { date: dateText(language, new Date(time)), time: clockTime(time) });
  /** Which session of Claude Code wrote it, and where. */
  const whose = ({ author, session, branch }: KbRevisionSummary) => {
    if (author !== "claude") return {};
    const lines = [sessionText(t, sessionTopic(session, entry, sessions))];
    if (branch && !defaults.includes(branch)) lines.push(t("kb.session.branch", { branch }));
    return tip(lines.join("\n"));
  };
  return (
    <>
      <div className="a-items r-revisions">
        {(all ? history : history.slice(0, SHOWN)).map((one) => (
          <Item
            key={one.rev}
            focusKey={`revision:${one.rev}`}
            lead={<AuthorMark author={{ kind: one.author, name: authorName(t, one.author) }} />}
            text={<span {...whose(one)}>{authorName(t, one.author)}</span>}
            detail={changeText(t, one, entry.kind, imports[one.rev])}
            end={compactTime(language, one.createdAt)}
            selected={one.rev === chosen}
            onOpen={() => setChosen(one.rev)}
          />
        ))}
        {!all && history.length > SHOWN && (
          <Button variant="ghost" onClick={() => setAll(true)}>
            {t("common.show_all_n", { n: history.length })}
          </Button>
        )}
      </div>
      {at && (
        <section className="r-revision" aria-label={shortId("kb", entry.id)}>
          <Notice
            icon={History}
            actions={
              restore && (
                <Button variant="ghost" compact onClick={restore}>
                  {t("history.restore")}
                </Button>
              )
            }
          >
            {t("history.version", { datetime: day(at.createdAt), author: authorInline(t, at.author) })}
          </Notice>
          <Segmented
            label={t("common.history")}
            value={as}
            options={[
              { value: "changes", label: t("history.changes") },
              { value: "text", label: t("history.text") },
            ]}
            onChange={setAs}
          />
          <Revision projectId={entry.projectId} id={entry.id} rev={at.rev} as={as} />
        </section>
      )}
    </>
  );
}

/** Lines drawn at once: a long text goes on with a button. */
const LINES = 1_000;

function Revision({ projectId, id, rev, as }: { projectId: number; id: number; rev: number; as: "text" | "changes" }) {
  const { t } = useApp();
  const now = useQuery("kb.revision", { id, rev }).data;
  // The first has none before it: all of it is new.
  const before = useQuery("kb.revision", { id, rev: Math.max(1, rev - 1) }).data;
  const [all, setAll] = useState(false);
  const lines = useMemo(
    () => (as === "changes" && now && before ? lineDiff(rev === 1 ? "" : before.body, now.body) : []),
    [as, rev, now, before],
  );
  if (!now || !before) return null;
  if (as === "text") return <Markdown text={now.body} role="document" projectId={projectId} />;
  const renamed = rev > 1 && (now.title !== before.title || now.summary !== before.summary);
  return (
    <>
      {renamed && (
        <Code digits={1}>
          {lineDiff(`${before.title}\n${before.summary}`, `${now.title}\n${now.summary}`).map((line) => (
            <DiffLine key={`${line.kind}${line.before}/${line.after}`} kind={line.kind}>
              {line.text}
            </DiffLine>
          ))}
        </Code>
      )}
      {lines.length > 0 && (
        <Code digits={String(lines.length).length}>
          {(all ? lines : lines.slice(0, LINES)).map((line) => (
            <DiffLine
              key={`${line.before}/${line.after}`}
              kind={line.kind}
              {...(line.before !== undefined && { before: line.before })}
              {...(line.after !== undefined && { after: line.after })}
            >
              {line.text}
            </DiffLine>
          ))}
        </Code>
      )}
      {!all && lines.length > LINES && (
        <Button variant="ghost" onClick={() => setAll(true)}>
          {t("common.show_all_n", { n: lines.length })}
        </Button>
      )}
    </>
  );
}
