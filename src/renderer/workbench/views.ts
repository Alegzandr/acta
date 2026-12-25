/**
 * The views this version draws, by platform. A view that is not here has no
 * place, no command and no key: a part of the app that brings one adds its line.
 */
import {
  Bot,
  FolderTree,
  GitGraph,
  Globe,
  Inbox,
  Library,
  ListTree,
  type LucideIcon,
  MessageCircle,
  SquareTerminal,
  Terminal,
} from "lucide-react";
import { type ComponentType, type LazyExoticComponent, lazy } from "react";
import type { Has, ViewId } from "../../shared/layout.ts";
import { InboxView } from "./inbox-view.tsx";
import { KnowledgeView } from "./knowledge-view.tsx";
import { ProjectsView } from "./projects-view.tsx";

export const VIEW_ICONS: Record<ViewId, LucideIcon> = {
  projects: ListTree,
  inbox: Inbox,
  knowledge: Library,
  terminal: SquareTerminal,
  chat: MessageCircle,
  agent_browser: Globe,
  free_claude: Terminal,
  sessions: Bot,
  files: FolderTree,
  commits: GitGraph,
};

/** The heavy ones load the first time they are shown. Each draws itself in a `ViewFrame`. */
export const VIEW_CONTENT: Partial<Record<ViewId, ComponentType | LazyExoticComponent<ComponentType>>> = {
  projects: ProjectsView,
  inbox: InboxView,
  knowledge: KnowledgeView,
  terminal: lazy(() => import("../terminal/tools.tsx").then((module) => ({ default: module.TerminalView }))),
  free_claude: lazy(() => import("../terminal/tools.tsx").then((module) => ({ default: module.FreeClaudeView }))),
  chat: lazy(() => import("../web/chat.tsx").then((module) => ({ default: module.ChatView }))),
  agent_browser: lazy(() => import("../web/browser.tsx").then((module) => ({ default: module.AgentBrowserView }))),
  sessions: lazy(() => import("../terminal/list.tsx").then((module) => ({ default: module.SessionsView }))),
  files: lazy(() => import("../repo/files.tsx").then((module) => ({ default: module.FilesView }))),
  commits: lazy(() => import("../repo/commits.tsx").then((module) => ({ default: module.CommitsView }))),
};

export const hasView: Has = (view) => VIEW_CONTENT[view] !== undefined;
