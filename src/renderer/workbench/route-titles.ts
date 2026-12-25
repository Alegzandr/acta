/** What a tab says of its page: the record's title, read again when the data changes. */
import {
  BookMarked,
  BookOpen,
  CalendarDays,
  CircleQuestionMark,
  FileDiff,
  FileText,
  Folder,
  Import,
  Inbox,
  KeyRound,
  Layers,
  type LucideIcon,
  MessagesSquare,
  Settings,
  SquareTerminal,
  Trash2,
  User,
  Users,
} from "lucide-react";
import { useEffect, useState } from "react";
import { type Status, topicIn } from "../../core/model.ts";
import type { Translate } from "../../shared/i18n/index.ts";
import { type Route, routeKey } from "../../shared/route.ts";
import { useApp } from "../context.ts";
import { call, useRevision } from "../data.ts";
import { newDocuments } from "../knowledge/new-documents.ts";
import { type Places, usePlaces } from "../places.ts";

export interface RouteTitle {
  title: string;
  icon?: LucideIcon;
  status?: Status;
}

const fileName = (path: string) => path.split("/").at(-1) ?? path;

/** What the tree and the catalogue know. `undefined`: the record has to be read. */
function known(t: Translate, places: Places, route: Route): RouteTitle | undefined {
  switch (route.page) {
    case "topic": {
      const topic = topicIn(places.trees, route.id);
      return topic ? { title: topic.title, status: topic.status } : { title: `T-${route.id}` };
    }
    case "epic":
      return { title: places.title({ level: "epic", id: route.id }), icon: Layers };
    case "project":
      return { title: places.title({ level: "project", id: route.id }), icon: Folder };
    case "inbox":
      return { title: t("tree.inbox"), icon: Inbox };
    case "questions":
      return { title: t("section.questions"), icon: CircleQuestionMark };
    case "knowledge":
      return { title: t("tree.knowledge"), icon: BookOpen };
    case "newDocument":
      return { title: newDocuments.get(route.id)?.text.title ?? "", icon: BookOpen };
    case "trash":
      return { title: t("tree.trash"), icon: Trash2 };
    case "imports":
      return { title: t("imports.title"), icon: Import };
    case "week":
      return { title: t("week.title"), icon: CalendarDays };
    case "contacts":
      return { title: t("contacts.title"), icon: Users };
    case "vault":
      return { title: t("vault.title"), icon: KeyRound };
    case "settings":
      return { title: t("tree.settings"), icon: Settings };
    case "shortcuts":
      return { title: t("cmd.shortcuts"), icon: SquareTerminal };
    case "guide":
      return { title: t("cmd.guide"), icon: BookMarked };
    case "file":
      return { title: fileName(route.path), icon: FileText };
    case "diff":
      return { title: fileName(route.file.path), icon: FileDiff };
    default:
      return undefined;
  }
}

async function read(route: Route): Promise<RouteTitle | null> {
  if (route.page === "contact") {
    const result = await call("people.contact", { id: route.id });
    return "ok" in result && result.ok ? { title: result.ok.name, icon: User } : null;
  }
  if (route.page === "transcript") {
    const result = await call("transcripts.transcript", { id: route.id });
    return "ok" in result ? { title: result.ok.title, icon: MessagesSquare } : null;
  }
  if (route.page === "kb") {
    const result = await call("kb.entry", { id: route.id });
    return "ok" in result ? { title: result.ok.title, icon: BookOpen } : null;
  }
  if (route.page === "vaultEntry") {
    const result = await call("vault.entry", { id: route.id });
    return "ok" in result && result.ok ? { title: result.ok.title, icon: KeyRound } : null;
  }
  return null;
}

export function useRouteTitles(routes: (Route | null)[]): (route: Route | null) => RouteTitle {
  const { t } = useApp();
  const places = usePlaces();
  const revision = useRevision();
  const [names, setNames] = useState<Partial<Record<string, RouteTitle>>>({});
  const unknown = routes.filter((route) => route !== null && known(t, places, route) === undefined) as Route[];
  const keys = unknown.map(routeKey).join(" ");
  // `keys` stands for the routes, new at each render.
  // biome-ignore lint/correctness/useExhaustiveDependencies: see above
  useEffect(() => {
    let stale = false;
    void Promise.all(unknown.map(async (route) => [routeKey(route), await read(route)] as const)).then((found) => {
      if (!stale && found.length > 0) setNames(Object.fromEntries(found.filter(([, name]) => name !== null)));
    });
    return () => {
      stale = true;
    };
  }, [keys, revision]);
  return (route) => {
    if (!route) return { title: "Acta" };
    return known(t, places, route) ?? names[routeKey(route) ?? ""] ?? { title: "" };
  };
}
