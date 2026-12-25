/** A meeting's transcript: what was said, who was there and what came out of it. */
import {
  Bot,
  Circle,
  CircleHelp,
  Ellipsis,
  FileText,
  GitCommitHorizontal,
  Layers,
  type LucideIcon,
  MessageSquare,
  Pin,
  Signpost,
  UserRound,
} from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { type EntryKind, type Owner, ownerId, shortId, type Transcript } from "../../core/model.ts";
import type { OutputRow } from "../../core/store/transcript-outputs.ts";
import { longTime } from "../../shared/i18n/time.ts";
import type { Route } from "../../shared/route.ts";
import { useAskAgent } from "../ask-agent.ts";
import { useCommandItem } from "../commands/menu-item.ts";
import { useCommands } from "../commands/use-commands.ts";
import { useApp } from "../context.ts";
import { useQuery } from "../data.ts";
import {
  AddFact,
  Button,
  Fact,
  FieldRow,
  Fields,
  IconButton,
  Item,
  PageHead,
  Region,
  StatusGlyph,
  TranscriptOutcome,
  TranscriptPage as TranscriptScreen,
} from "../design/index.ts";
import { useRowKeys } from "../list-keys.ts";
import type { Anchor } from "../markdown/popover.tsx";
import { DatePicker } from "../pickers/date-picker.tsx";
import { ownerRoute, type Places, usePageProject, usePlaces } from "../places.ts";
import { TitleEdit } from "../record/text-edit.tsx";
import { fromRow, type Searched, useFind } from "../repo/find.tsx";
import { useTranscriptOn } from "../session-page.ts";
import { addPerson, copyCommand, markNotProcessed, remove, rename, setDay, takeOff } from "../transcripts/actions.ts";
import { Lines, type LinesHandle } from "../transcripts/lines.tsx";
import { dayText, findLines, linesOf, processCommand, TITLE_MAX, type TranscriptMatch } from "../transcripts/model.ts";
import { PeoplePopover } from "../transcripts/people.tsx";
import { useMenu } from "../vault/use-menu.tsx";
import { Loaded } from "./loaded.tsx";

export function TranscriptPage({ id }: { id: number }) {
  return (
    <Loaded query={useQuery("transcripts.transcript", { id })} record={{ kind: "transcript", id }}>
      {(transcript) => <View transcript={transcript} />}
    </Loaded>
  );
}

/** From the project down to the record it is on. */
function crumbsOf(places: Places, { owner, projectId }: Transcript, go: (route: Route) => void) {
  const epicId = owner.level === "topic" ? places.get(owner)?.place.epicId : null;
  const above: Owner[] = [
    { level: "project", id: projectId },
    ...(epicId ? [{ level: "epic", id: epicId } as const] : []),
    ...(owner.level === "project" ? [] : [owner]),
  ];
  return above.map((one) => ({ label: places.title(one), onOpen: () => go(ownerRoute(one)) }));
}

function View({ transcript }: { transcript: Transcript }) {
  const app = useApp();
  const { t, go, preferences } = app;
  const { language } = preferences;
  const { id, owner, projectId, title, metOn, participants, processedAt, processedBy } = transcript;
  const places = usePlaces();
  const text = useQuery("transcripts.text", { id }).data;
  const outputs = useQuery("transcripts.outputs", { id }).data ?? [];
  const read = useMemo(() => linesOf(text ?? ""), [text]);
  const lines = useRef<LinesHandle>(null);
  const searched = useMemo(
    (): Searched<TranscriptMatch> => ({
      // Its words never change.
      version: String(id),
      find: (query) => findLines(read.lines, query),
      near: (matches) => fromRow(matches, lines.current?.seen() ?? 0) % Math.max(1, matches.length),
      show: ([row]) => lines.current?.show(row),
      drawn: (matches, at, length) => lines.current?.drawn(matches, at, length) ?? { all: [], current: undefined },
    }),
    [id, read],
  );
  const find = useFind(text ? searched : null);
  const [renaming, setRenaming] = useState(false);
  const [open, setOpen] = useState<{ kind: "day" | "people"; at: Anchor } | null>(null);
  const item = useCommandItem();
  const [menu, openMenu] = useMenu();
  const facts = useRef<HTMLSpanElement>(null);
  useRowKeys();
  usePageProject(projectId);
  useTranscriptOn(id, owner);
  const { ready, agent, ask } = useAskAgent(app, ownerId(owner));
  const process = () => void ask(processCommand(id), "transcript.process_busy");

  const processed = processedAt !== null;
  const show = (kind: "day" | "people", at: HTMLElement) => setOpen({ kind, at: at.getBoundingClientRect() });
  /** From a key, it hangs from its fact. */
  const showFrom = (kind: "day" | "people") => {
    const buttons = facts.current?.querySelectorAll("button");
    const at = buttons?.[kind === "day" ? 0 : 1];
    if (at) show(kind, at);
  };
  const leave = () => go(ownerRoute(owner));
  const unmark = () => markNotProcessed(app, transcript);
  const drop = () => remove(app, transcript, leave);
  useCommands({
    "transcript.find": { run: find.start, disabled: !text },
    "transcript.rename": { run: () => setRenaming(true) },
    "transcript.date": { run: () => showFrom("day") },
    "transcript.person": { run: () => showFrom("people") },
    "transcript.process": { run: process, disabled: processed },
    "transcript.copy_command": { run: () => copyCommand(app, id), disabled: processed },
    "transcript.not_processed": { run: unmark, disabled: !processed },
    "transcript.delete": { run: drop, keyless: true },
  });
  const more = (at: HTMLElement) =>
    openMenu(at, t("common.more"), [
      ...(processed
        ? [item("transcript.not_processed", { run: unmark })]
        : [
            item("transcript.process", { run: process, label: t("transcript.process", agent) }),
            item("transcript.copy_command", { run: () => copyCommand(app, id) }),
          ]),
      "line",
      item("transcript.rename", { run: () => setRenaming(true) }),
      "line",
      item("transcript.delete", { run: drop, keyless: true }),
    ]);

  const place = places.get(owner)?.place ?? { projectId, epicId: null };
  return (
    <>
      <TranscriptScreen
        head={
          <PageHead
            crumbs={crumbsOf(places, transcript, go)}
            id={shortId("transcript", id)}
            title={
              renaming ? (
                <TitleEdit
                  label={t("cmd.transcript_rename")}
                  value={title}
                  needed={t("error.save")}
                  max={TITLE_MAX}
                  onSave={(next, gone) => rename(app, transcript, next, gone)}
                  onClose={() => setRenaming(false)}
                />
              ) : (
                // biome-ignore lint/a11y/noStaticElementInteractions: a pointer's shortcut for F2
                <span onDoubleClick={() => setRenaming(true)}>{title}</span>
              )
            }
            actions={<IconButton icon={Ellipsis} label={t("common.more")} onClick={(e) => more(e.currentTarget)} />}
            facts={
              <span ref={facts} className="r-facts">
                {metOn ? (
                  <Fact tooltip={t("cmd.transcript_date")} keys="D" onEdit={(at) => show("day", at)}>
                    {dayText(language, metOn)}
                  </Fact>
                ) : (
                  <AddFact label={t("transcript.date")} keys="D" onAdd={() => showFrom("day")} />
                )}
                {participants.length > 0 ? (
                  <Fact label={t("transcript.people")} onEdit={(at) => show("people", at)}>
                    {participants.map(({ name }) => name).join(", ")}
                  </Fact>
                ) : (
                  <AddFact label={t("transcript.add_person")} keys="P" onAdd={() => showFrom("people")} />
                )}
              </span>
            }
          />
        }
        find={find.open && find.bar(() => lines.current?.focus())}
        side={
          <>
            <TranscriptOutcome
              processed={
                processed
                  ? t(processedBy === "human" ? "transcript.processed_by_you" : "transcript.processed", {
                      when: longTime(language, processedAt),
                    })
                  : undefined
              }
              hint={ready ? t("transcript.process_hint") : t("onboarding.fill_needs_setup", agent)}
              action={
                <Button icon={Bot} variant="primary" onClick={process}>
                  {t("transcript.process", agent)}
                </Button>
              }
            >
              {outputs.length > 0 && outputs.map((output) => <Output key={output.uuid} output={output} />)}
            </TranscriptOutcome>
            <Region title={t("common.details")}>
              <Fields>
                <FieldRow label={t("transcript.source")}>{transcript.source || t("transcript.pasted")}</FieldRow>
                <FieldRow label={t("transcript.length")}>{t("transcript.lines", { n: transcript.lines })}</FieldRow>
              </Fields>
              <p className="a-quiet a-transcript-added">
                {t("transcript.added", { when: longTime(language, transcript.createdAt) })}
              </p>
            </Region>
          </>
        }
      >
        <Lines ref={lines} text={read} label={title} onDrawn={find.paint} />
      </TranscriptScreen>
      {open?.kind === "day" && (
        <DatePicker
          label={t("transcript.date")}
          at={open.at}
          current={metOn}
          onPick={(day) => setDay(app, transcript, day)}
          onClose={() => setOpen(null)}
        />
      )}
      {open?.kind === "people" && (
        <PeoplePopover
          at={open.at}
          place={place}
          people={participants}
          onOpen={(person) => go({ page: "contact", id: person.id })}
          onAdd={(person) => addPerson(app, transcript, person)}
          onTakeOff={(person) => takeOff(app, transcript, person.id)}
          onClose={() => setOpen(null)}
        />
      )}
      {menu}
    </>
  );
}

const ENTRY_ICONS: Record<EntryKind, LucideIcon> = {
  decision: Signpost,
  discussion: MessageSquare,
  progress: GitCommitHorizontal,
  system: GitCommitHorizontal,
};
const KIND_ICONS: Record<string, LucideIcon> = {
  topic: Circle,
  epic: Layers,
  entry: MessageSquare,
  question: CircleHelp,
  contact: UserRound,
};

function routeOf({ record, found }: OutputRow): Route | null {
  if (!record || !found) return null;
  const { kind, id } = record;
  if (kind === "question" && found.on) return { page: "questions", owner: found.on };
  if (found.on) return ownerRoute(found.on);
  return kind === "topic" || kind === "epic" || kind === "contact" || kind === "kb" ? { page: kind, id } : null;
}

/** Something that came out of it. One deleted since keeps its row. */
function Output({ output }: { output: OutputRow }) {
  const { t, go } = useApp();
  const { kind, ref, found } = output;
  const icon =
    (found?.entryKind && ENTRY_ICONS[found.entryKind]) ??
    (found?.kbKind === "memory" ? Pin : (KIND_ICONS[kind] ?? FileText));
  const route = routeOf(output);
  return (
    <Item
      focusKey={`output:${output.uuid}`}
      icon={icon}
      lead={found?.status && <StatusGlyph status={found.status} />}
      wrap
      text={found?.title ?? <span className="a-quiet">{t("transcript.output_deleted")}</span>}
      end={ref}
      onOpen={() => route && go(route)}
    />
  );
}
