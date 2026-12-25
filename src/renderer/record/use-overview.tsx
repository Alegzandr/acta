/** The Overview of a project or an epic: what needs its reader, the last 7 days, and the figures. */
import {
  CircleCheck,
  CircleDot,
  CircleHelp,
  CirclePause,
  CirclePlus,
  ClockAlert,
  FileBadge,
  Import,
  Inbox,
  Signpost,
} from "lucide-react";
import type { Owner, ProjectTree, Question, TopicSummary } from "../../core/model.ts";
import { ownerId } from "../../core/model.ts";
import type { Scope } from "../../core/store/questions.ts";
import type { CommandHandlers } from "../commands/use-commands.ts";
import { useApp } from "../context.ts";
import { useQuery } from "../data.ts";
import type { Attention, Figure, WeekLine } from "../design/index.ts";
import { due, today } from "../format.ts";
import { openImports } from "../imports/state.ts";
import { usePlaces } from "../places.ts";
import { isOverdue } from "../questions/model.ts";
import { openQuestions } from "../questions/open.ts";
import { ask } from "../vault/asks.ts";
import { expiry } from "../vault/rows.ts";
import { attentionOf, type LineKind, NAMED } from "./overview-model.ts";
import type { Chip, TableView } from "./topic-table.ts";

const ICONS = {
  blocked: CirclePause,
  overdue: ClockAlert,
  questions: CircleHelp,
  certs: FileBadge,
  idle: CircleDot,
  inbox: Inbox,
};

const CHIPS: Chip[] = ["blocked", "idle", "done", "decided", "created"];

interface Props {
  owner: Scope;
  projectId: number;
  view: TableView;
  /** Filters the table, and takes the reader to it. */
  onFilter(patch: Partial<TableView>): void;
}

export function useOverview({ owner, projectId, view, onFilter }: Props) {
  const { t, preferences, go } = useApp();
  const { language } = preferences;
  const places = usePlaces();
  const o = useQuery("overview.figures", owner).data;
  const lists = useQuery("overview.lists", { scope: owner, filters: [...NAMED] }).data;
  const questions = useQuery("questions.find", {
    projectId,
    filter: { statuses: ["open"], ...(owner.level === "epic" && { epicId: owner.id }) },
  }).data;
  const certificates = useQuery("vault.certificateEnds", { projectId }).data;
  if (!o || !lists || !questions || !certificates) {
    return { attention: [], onAttention: () => {}, week: [], figures: [], toCheck: 0, commands: {} };
  }

  const late = questions.filter((question: Question) => isOverdue(question, today()));
  // The vault belongs to the project: an epic does not say it twice.
  const ending = (owner.level === "project" ? certificates : []).flatMap((certificate) => {
    const ends = expiry(t, language, certificate.validUntil);
    return ends ? [{ ...certificate, ends }] : [];
  });
  const [soonest] = ending;
  const chip = (id: Chip) => onFilter({ chip: id, filter: "open", sort: null });
  const overdue = () => onFilter({ chip: null, filter: "overdue", sort: null });
  const lateQuestions = () => openQuestions(go, owner, "overdue");

  /** The one record of a line, named. */
  const only = (kind: LineKind): { owner: Owner; topic?: TopicSummary | undefined } | null => {
    const at = NAMED.indexOf(kind as (typeof NAMED)[number]);
    const [item, ...others] = lists[at] ?? [];
    if (!item || others.length > 0) return null;
    return { owner: { level: "topic", id: item.record.id }, topic: topicIn(places.tree(projectId), item.record.id) };
  };
  const counted: Record<LineKind, (n: number) => string> = {
    blocked: (n) => t("overview.blocked", { n }),
    overdue: (n) => t("overview.overdue", { n }),
    questions: (n) => t("overview.questions_late", { n }),
    certs: (n) => t(soonest?.ends.tone === "danger" ? "overview.certs_expired" : "overview.certs", { n }),
    idle: (n) => t("overview.idle", { n }),
    inbox: (n) => t("overview.inbox", { n, days: o.inboxOldestDays ?? 0 }),
  };
  const several: Record<LineKind, () => void> = {
    blocked: () => chip("blocked"),
    overdue,
    questions: lateQuestions,
    certs() {
      if (soonest) ask(soonest.id, "choose");
      go({ page: "vault", id: projectId });
    },
    idle: () => chip("idle"),
    inbox: () => go({ page: "inbox", id: projectId }),
  };

  const lines = attentionOf(o, owner.level, ending.length).map(({ kind, n }) => {
    const base = { id: kind, icon: ICONS[kind] };
    const [question] = late;
    if (kind === "questions" && n === 1 && question) {
      const when = due(t, language, question.expectedOn);
      const line: Attention = { ...base, text: question.text, detail: places.path(question.owner) };
      if (when) line.badge = { tone: "danger", text: when.text };
      return { line, open: lateQuestions };
    }
    if (kind === "certs" && n === 1 && soonest) {
      const { tone, short } = soonest.ends;
      const line: Attention = { ...base, text: soonest.title, badge: { tone, text: short } };
      return { line, open: () => go({ page: "vaultEntry", id: soonest.id }) };
    }
    const one = n === 1 ? only(kind) : null;
    if (!one?.topic) return { line: { ...base, text: counted[kind](n) }, open: several[kind] };
    const when = kind === "overdue" && due(t, language, one.topic.dueOn);
    // A badge says what is wrong: the line under it says where.
    const { epicId, title } = one.topic;
    const epic = owner.level === "project" && epicId !== null && places.title({ level: "epic", id: epicId });
    const line: Attention = { ...base, text: title };
    if (kind === "idle") line.detail = counted[kind](n);
    else if (epic) line.detail = epic;
    if (when) line.badge = { tone: "danger", text: when.text };
    if (kind === "blocked") line.badge = { tone: "warning", text: t("status.blocked") };
    return { line, open: () => go({ page: "topic", id: one.owner.id }) };
  });

  const week: WeekLine[] = [
    { id: "done", icon: CircleCheck, n: o.done, text: t("overview.week.done", { n: o.done }), chip: "done" as const },
    {
      ...{ id: "decisions", icon: Signpost, n: o.decisions },
      ...{ text: t("overview.week.decisions", { n: o.decisions }), chip: "decided" as const },
    },
    {
      ...{ id: "new", icon: CirclePlus, n: o.created },
      ...{ text: t("overview.week.new", { n: o.created }), chip: "created" as const },
    },
  ].flatMap(({ n, chip: to, ...line }) => (n > 0 ? [{ ...line, onOpen: () => chip(to) }] : []));
  if (o.imports > 0) {
    week.push({
      ...{ id: "imports", icon: Import, text: t("overview.week.imports", { n: o.imports }) },
      onOpen: () => openImports({ go }),
    });
  }

  const { done, total } = progressIn(places.tree(projectId), owner);
  const figures: Figure[] = [
    { id: "done", label: t("status.done"), value: done, of: `/ ${total}` },
    {
      ...{ id: "blocked", label: t("status.blocked"), value: o.blocked, pressed: view.chip === "blocked" },
      ...(o.blocked > 0 && { onOpen: () => chip("blocked") }),
    },
    {
      ...{ id: "overdue", label: t("table.filter.overdue"), value: o.overdue + late.length },
      pressed: !view.chip && view.filter === "overdue",
      // The table holds topics: late questions alone are read on their own page.
      ...(o.overdue > 0 ? { onOpen: overdue } : late.length > 0 && { onOpen: lateQuestions }),
    },
    {
      ...{ id: "questions", label: t("section.questions"), value: questions.length },
      ...(late.length > 0 && {
        badge: { tone: "danger" as const, text: t("overview.figure_late", { n: late.length }) },
      }),
      ...(questions.length > 0 && { onOpen: () => openQuestions(go, owner, "open") }),
    },
  ];
  const commands: CommandHandlers = {
    ...Object.fromEntries(
      CHIPS.map((id) => [`overview.${id}`, { run: () => chip(id), checked: view.chip === id }] as const),
    ),
    "overview.questions_late": { run: lateQuestions },
  };
  return {
    commands,
    attention: lines.map(({ line }) => line),
    onAttention: (id: string) => lines.find(({ line }) => line.id === id)?.open(),
    week,
    figures,
    toCheck: owner.level === "project" ? o.staleMemories : 0,
  };
}

const topicIn = (tree: ProjectTree | undefined, id: number) =>
  tree && [...tree.looseTopics, ...tree.epics.flatMap(({ topics }) => topics)].find((topic) => topic.id === id);

const progressIn = (tree: ProjectTree | undefined, owner: Scope) =>
  (owner.level === "project"
    ? tree?.project.progress
    : tree?.epics.find(({ epic }) => ownerId({ level: "epic", id: epic.id }) === ownerId(owner))?.epic.progress) ?? {
    done: 0,
    total: 0,
  };
