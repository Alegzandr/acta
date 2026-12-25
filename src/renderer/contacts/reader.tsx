/** A contact as it is read, on its own page and beside the list (docs/design/components-contacts.md 5). */

import {
  Captions,
  Check,
  ChevronDown,
  ChevronRight,
  CircleDot,
  Ellipsis,
  Layers,
  type LucideIcon,
  Pencil,
  StickyNote,
  UserRound,
  Users,
} from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { type Contact, type Question, refId, sameLevel, shortId } from "../../core/model.ts";
import type { ToReport } from "../../core/store/contact-page.ts";
import { dateText, longTime } from "../../shared/i18n/time.ts";
import { act } from "../act.ts";
import { useCommandItem } from "../commands/menu-item.ts";
import { runCommand, useCommands } from "../commands/use-commands.ts";
import { useApp } from "../context.ts";
import { call, useQuery } from "../data.ts";
import {
  AddFact,
  Button,
  DueText,
  Fact,
  FieldRow,
  Fields,
  Icon,
  IconButton,
  Item,
  Notice,
  Reader,
  Region,
} from "../design/index.ts";
import { useLeftDrafts } from "../drafts.ts";
import { authorInline, due } from "../format.ts";
import { FromImport } from "../imports/from.tsx";
import { useHeld } from "../list-keys.ts";
import { Markdown } from "../markdown.tsx";
import { details, levels, moveRefusal, outside, sameName } from "../people.ts";
import { type Choice, Choose } from "../pickers/choose.tsx";
import { usePlaces } from "../places.ts";
import { sameEditor } from "../questions/model.ts";
import { QuestionRow } from "../questions/row.tsx";
import { useEditing, useLeftQuestions } from "../questions/section.tsx";
import { setReported } from "../record/actions.ts";
import { useUnfolded } from "../record/folds.tsx";
import { store } from "../store.ts";
import { useMenu } from "../vault/use-menu.tsx";
import { type ContactField, keepBoth, mergeInto, moveTo, removeContact } from "./actions.ts";
import { DRAFT_FIELDS, FieldEdit } from "./field.tsx";

interface Props {
  contact: Contact;
  /** Where to go once it is deleted, or merged into another. */
  onGone(into: number | null): void;
  /** Beside a list only: whether the reader has no room there, and the contact was opened on its page instead. */
  onHidden?: () => boolean;
}

const FIELDS = Object.keys(DRAFT_FIELDS) as ContactField[];

/** What was asked of a contact whose page had to open first, for as long as opening takes. */
const onItsPage = store<{ id: number; command: string } | null>(null);
const OPENING_MS = 2000;
function askOnItsPage(asked: { id: number; command: string }): void {
  onItsPage.set(asked);
  setTimeout(() => onItsPage.get() === asked && onItsPage.set(null), OPENING_MS);
}

export function ContactReader({ contact, onGone, onHidden }: Props) {
  const app = useApp();
  const { t, preferences } = app;
  const { language } = preferences;
  const { id, name, level, deletedAt } = contact;
  const live = deletedAt === null;
  const places = usePlaces();
  const item = useCommandItem();
  const [menu, openMenu] = useMenu();
  const [open, setOpen] = useState<Partial<Record<ContactField, "typed" | "restored">>>({});
  const [choosing, setChoosing] = useState<{ label: string; choices: Choice[] } | null>(null);
  useLeftDrafts(shortId("contact", id), null, (fields) => {
    const left = FIELDS.filter((field) => fields.includes(DRAFT_FIELDS[field]));
    setOpen((now) => ({ ...Object.fromEntries(left.map((field) => [field, "restored"])), ...now }));
  });

  const edit = (field: ContactField) => live && setOpen((now) => ({ ...now, [field]: "typed" }));
  const field = (which: ContactField, label: string, placeholder?: string): ReactNode =>
    open[which] && live ? (
      <FieldEdit
        contact={contact}
        field={which}
        label={label}
        {...(placeholder && { placeholder })}
        quiet={open[which] === "restored"}
        onClose={() => setOpen((now) => ({ ...now, [which]: undefined }))}
      />
    ) : null;

  const chooseLevel = async () => {
    // Asked now: what names them decides where they can go.
    const uses = await call("people.uses", { id });
    if (!("ok" in uses)) return app.toast(t("error.save"), "error");
    const choices = levels(places.trees).map((to): Choice => {
      const title = places.levelLabel(t, to);
      const left = outside(uses.ok, to);
      const current = sameLevel(to, level);
      return {
        id: `${to.projectId}/${to.epicId}`,
        title,
        icon: to.projectId === null ? Users : to.epicId === null ? CircleDot : Layers,
        ...(current && { detail: t("contact.level.current") }),
        ...(!current && left.length > 0 && { detail: t("contact.move.blocked"), refusal: moveRefusal(t, title, left) }),
        run: () => {
          if (!current) moveTo(app, contact, to);
        },
      };
    });
    setChoosing({ label: t("contact.move"), choices });
  };
  const merge = async (into: Contact) => {
    if (await mergeInto(app, contact, into)) onGone(into.id);
  };
  const chooseMerge = async () => {
    const all = await call("people.contacts", null);
    if (!("ok" in all)) return app.toast(t("error.save"), "error");
    const others = all.ok.map((one) => one.contact).filter((other) => other.id !== id);
    setChoosing({
      label: t("contact.merge"),
      choices: others.map((other) => ({
        id: String(other.id),
        title: other.name,
        detail: [details(other), places.levelLabel(t, other.level)].filter(Boolean).join(", "),
        icon: UserRound,
        run: () => void merge(other),
      })),
    });
  };
  const remove = async () => {
    if (await removeContact(app, id)) onGone(null);
  };

  /** A narrow list hides its reader: the contact opens on its page, where the same can be done. */
  const command = (name: string, run: () => void) => ({
    [name]: {
      run: () => {
        if (onHidden?.()) askOnItsPage({ id, command: name });
        else run();
      },
    },
  });
  useCommands(
    live
      ? {
          ...command("contact.rename", () => edit("name")),
          ...command("contact.move", () => void chooseLevel()),
          "contact.delete": { run: () => void remove(), keyless: !onHidden },
          ...command("contact.job_title", () => edit("jobTitle")),
          ...command("contact.company", () => edit("company")),
          ...command("contact.email", () => edit("email")),
          ...command("contact.address", () => edit("addressNote")),
          ...command("contact.merge", () => void chooseMerge()),
        }
      : {},
  );
  // Asked for in a list too narrow for its reader.
  const beside = onHidden !== undefined;
  const asked = onItsPage.use();
  useEffect(() => {
    if (beside || asked?.id !== id) return;
    onItsPage.set(null);
    runCommand(asked.command, null);
  }, [beside, id, asked]);

  const row = (which: "jobTitle" | "company" | "email", label: string) =>
    open[which] && live ? (
      <FieldRow label={label} open>
        {field(which, label)}
      </FieldRow>
    ) : (
      contact[which] && (
        <FieldRow label={label}>
          {live ? (
            <button type="button" className="a-field-edit" data-field={which} onClick={() => edit(which)}>
              {contact[which]}
            </button>
          ) : (
            contact[which]
          )}
        </FieldRow>
      )
    );
  const add = (which: ContactField, label: string) =>
    live && !contact[which] && !open[which] && <AddFact label={label} onAdd={() => edit(which)} />;
  const address = t("contact.section.address");
  const added = {
    id: shortId("contact", id),
    date: dateText(language, new Date(contact.createdAt)),
    author: authorInline(t, contact.createdBy),
  };
  return (
    <>
      <Reader
        title={field("name", t("contact.name_placeholder"), t("contact.name_placeholder")) ?? name}
        facts={
          <>
            {live ? <WorkLine contact={contact} /> : <Fact>{t("contact.in_trash")}</Fact>}
            <FromImport record={{ kind: "contact", id: contact.id }} fact />
            {add("jobTitle", t("contact.add.job_title"))}
            {add("company", t("contact.add.company"))}
            {add("email", t("contact.add.email"))}
            {add("addressNote", t("contact.add.address"))}
          </>
        }
        actions={
          live && (
            <IconButton
              icon={Ellipsis}
              label={t("common.more")}
              aria-haspopup="menu"
              onClick={(e) =>
                openMenu(e.currentTarget, name, [
                  item("contact.merge", { run: () => void chooseMerge() }),
                  "line",
                  item("contact.rename", { run: () => edit("name") }),
                  item("contact.move", { run: () => void chooseLevel() }),
                  "line",
                  item("contact.delete", { run: () => void remove(), keyless: !onHidden }),
                ])
              }
            />
          )
        }
        notice={
          live ? (
            <Duplicate contact={contact} onMerge={merge} />
          ) : (
            <Notice
              actions={
                <Button compact onClick={() => void act(app, "trash.restore", { kind: "contact", id })}>
                  {t("common.restore")}
                </Button>
              }
            >
              {t("contact.in_trash")}
            </Notice>
          )
        }
      >
        <Fields>
          {row("jobTitle", t("contact.prop.job_title"))}
          {row("company", t("contact.prop.company"))}
          {row("email", t("contact.prop.email"))}
          <FieldRow label={t("contact.prop.level")}>
            {live ? (
              <button type="button" className="a-field-edit" onClick={() => void chooseLevel()}>
                {places.levelLabel(t, level)}
              </button>
            ) : (
              places.levelLabel(t, level)
            )}
          </FieldRow>
        </Fields>
        {(contact.addressNote || open.addressNote) && (
          <Region
            title={address}
            end={
              live &&
              !open.addressNote && (
                <IconButton
                  icon={Pencil}
                  compact
                  label={t("common.pair", { label: t("common.edit"), value: address })}
                  onClick={() => edit("addressNote")}
                />
              )
            }
          >
            {field("addressNote", address, t("contact.address_placeholder")) ?? (
              <Markdown text={contact.addressNote ?? ""} />
            )}
          </Region>
        )}
        <Work contact={contact} />
        <p className="a-reader-meta">
          {contact.updatedAt > contact.createdAt
            ? t("contact.meta_updated", { ...added, when: longTime(language, contact.updatedAt) })
            : t("contact.meta", added)}
        </p>
      </Reader>
      {menu}
      {choosing && <Choose {...choosing} onClose={() => setChoosing(null)} />}
    </>
  );
}

const openQuestions = (questions: { status: string }[]) => questions.filter(({ status }) => status === "open").length;

/** "2 questions to ask, 1 thing to report in 2 projects". */
function WorkLine({ contact: { id } }: { contact: Contact }) {
  const { t } = useApp();
  const work = useQuery("people.work", { id }).data;
  if (!work) return null;
  const parts = {
    asked: t("count.person_asked", { n: openQuestions(work.questions) }),
    report: t("count.person_report", { n: work.report.length }),
  };
  const one = work.report.length === 0 ? parts.asked : openQuestions(work.questions) === 0 ? parts.report : null;
  if (one && work.projects <= 1) return <Fact>{one}</Fact>;
  return (
    <Fact>
      {work.projects > 1 ? t("contact.scope_projects", { ...parts, n: work.projects }) : t("contact.scope", parts)}
    </Fact>
  );
}

/** Another contact of the same name that some record could mean instead. */
function Duplicate({ contact, onMerge }: { contact: Contact; onMerge(into: Contact): Promise<void> }) {
  const app = useApp();
  const { t } = app;
  const places = usePlaces();
  const all = useQuery("people.contacts", null).data ?? [];
  const twins = sameName(contact, all);
  const apart = useQuery("people.distinctFrom", { id: contact.id }).data;
  const twin = apart && twins.find(({ id }) => !apart.includes(id));
  if (!twin) return null;
  return (
    <Notice
      actions={
        <>
          <Button compact onClick={() => void onMerge(twin)}>
            {t("contact.merge_into_it")}
          </Button>
          <Button compact variant="ghost" onClick={() => keepBoth(app, contact.id, twin.id)}>
            {t("contact.keep_both")}
          </Button>
        </>
      }
    >
      {t("contact.duplicate", { name: twin.name, level: places.levelLabel(t, twin.level) })}
    </Notice>
  );
}

const REPORT_ICONS: Record<ToReport["record"]["kind"], LucideIcon> = {
  topic: CircleDot,
  epic: Layers,
  note: StickyNote,
};

const NONE: Question[] = [];

/** What is open with them, and what is over, folded. */
function Work({ contact: { id, name } }: { contact: Contact }) {
  const app = useApp();
  const { t, preferences, go } = app;
  const places = usePlaces();
  const editing = useEditing();
  const work = useQuery("people.work", { id }).data;
  useLeftQuestions(work?.questions ?? NONE, editing);
  const questions = useHeld(work?.questions ?? NONE, editing.has, sameEditor);
  const transcripts = useQuery("transcripts.with", { id }).data ?? [];
  const [reportedShown, toggleReported] = useUnfolded(`${shortId("contact", id)}.reported`);
  const [closedShown, toggleClosed] = useUnfolded(`${shortId("contact", id)}.closed`);
  if (!work) return null;
  const open = questions.filter(({ status }) => status === "open");
  const closed = questions.filter(({ status }) => status !== "open");
  const { report, reported } = work;

  const question = (one: (typeof open)[number]) => (
    <QuestionRow
      key={one.id}
      question={one}
      known
      where={t("question.in", { level: places.label(t, one.owner) })}
      editing={editing.has(one.id)}
      quiet={editing.quiet(one.id)}
      onEdit={(on) => editing.set(one.id, on)}
    />
  );
  const item = ({ record, title, place, status, dueOn }: ToReport, done: boolean) => {
    const { kind } = record;
    const late = due(t, preferences.language, dueOn);
    const project = places.title({ level: "project", id: place.projectId });
    return (
      <Item
        key={refId(record)}
        icon={REPORT_ICONS[kind]}
        text={title}
        focusKey={`report:${refId(record)}`}
        detail={[project, status && t(`status.${status}`)].filter(Boolean).join(", ")}
        end={!done && late && <DueText due={late} />}
        actions={
          kind !== "note" && (
            <IconButton
              icon={Check}
              compact
              tabIndex={-1}
              label={t(done ? "report.unmark" : "report.mark")}
              onClick={() => setReported(app, place.projectId, { kind, id: record.id }, id, !done)}
            />
          )
        }
        onOpen={() => go(kind === "note" ? { page: "inbox", id: place.projectId } : { page: kind, id: record.id })}
      />
    );
  };
  const fold = (shown: boolean, toggle: () => void, label: string) => (
    <button type="button" className="a-fold-row" aria-expanded={shown} onClick={toggle}>
      <Icon of={shown ? ChevronDown : ChevronRight} />
      {label}
    </button>
  );
  if (questions.length + report.length + reported.length + transcripts.length === 0) {
    return <p className="a-reader-meta">{t("person.empty", { name })}</p>;
  }
  return (
    <>
      {questions.length > 0 && (
        <Region title={t("person.section.asked")} count={open.length}>
          <div className="a-items">{open.map(question)}</div>
          {closed.length > 0 && fold(closedShown, toggleClosed, t("questions.closed", { n: closed.length }))}
          {closedShown && <div className="a-items">{closed.map(question)}</div>}
        </Region>
      )}
      {report.length + reported.length > 0 && (
        <Region title={t("person.section.report")} count={report.length}>
          <div className="a-items">{report.map((one) => item(one, false))}</div>
          {reported.length > 0 &&
            fold(reportedShown, toggleReported, t("report.reported_count", { n: reported.length }))}
          {reportedShown && <div className="a-items">{reported.map((one) => item(one, true))}</div>}
        </Region>
      )}
      {transcripts.length > 0 && (
        <Region title={t("contact.section.transcripts")} count={transcripts.length}>
          <div className="a-items">
            {transcripts.map((one) => (
              <Item
                key={one.id}
                icon={Captions}
                text={one.title}
                focusKey={`transcript:${one.id}`}
                detail={places.path(one.owner)}
                onOpen={() => go({ page: "transcript", id: one.id })}
              />
            ))}
          </div>
        </Region>
      )}
    </>
  );
}
