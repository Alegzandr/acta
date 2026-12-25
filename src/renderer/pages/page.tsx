import { lazy, Suspense } from "react";
import { ownerId } from "../../core/model.ts";
import type { Route } from "../../shared/route.ts";
import { NewDocumentPage } from "../knowledge/new-document.tsx";
import { ContactPage, ContactsPage } from "./contacts.tsx";
import { NoPage } from "./first-run.tsx";
import { ImportsPage } from "./imports.tsx";
import { InboxPage } from "./inbox.tsx";
import { KbPage, KnowledgePage } from "./knowledge.tsx";
import { EpicPage, ProjectPage } from "./project.tsx";
import { QuestionsPage } from "./questions.tsx";
import { SettingsPage } from "./settings.tsx";
import { ShortcutsPage } from "./shortcuts.tsx";
import { TopicPage } from "./topic.tsx";
import { TranscriptPage } from "./transcript.tsx";
import { TrashPage } from "./trash.tsx";
import { VaultEntryPage, VaultPage } from "./vault.tsx";
import { WeekPage } from "./week.tsx";

/** Loaded when a file is first opened. */
const FilePage = lazy(() => import("../repo/file.tsx").then((module) => ({ default: module.FilePage })));
/** With its texts, when the Guide is first opened. */
const GuidePage = lazy(() => import("../guide/page.tsx").then((module) => ({ default: module.GuidePage })));
const DiffPage = lazy(() => import("../repo/diff.tsx").then((module) => ({ default: module.DiffPage })));

export function Page({ route }: { route: Route | null }) {
  switch (route?.page) {
    case "topic":
      return <TopicPage key={route.id} id={route.id} />;
    case "epic":
      return <EpicPage key={route.id} id={route.id} />;
    case "project":
      return <ProjectPage key={route.id} id={route.id} />;
    case "inbox":
      return <InboxPage key={route.id} id={route.id} />;
    case "questions":
      return <QuestionsPage key={ownerId(route.owner)} owner={route.owner} />;
    case "week":
      return <WeekPage />;
    case "contacts":
      return <ContactsPage />;
    case "contact":
      return <ContactPage key={route.id} id={route.id} />;
    case "vault":
      return <VaultPage key={route.id} projectId={route.id} />;
    case "vaultEntry":
      return <VaultEntryPage key={route.id} id={route.id} />;
    case "knowledge":
      return <KnowledgePage key={ownerId(route.owner)} owner={route.owner} />;
    case "kb":
      return <KbPage key={route.id} id={route.id} />;
    case "newDocument":
      return <NewDocumentPage key={route.id} route={route} />;
    case "transcript":
      return <TranscriptPage key={route.id} id={route.id} />;
    case "trash":
      return <TrashPage />;
    case "imports":
      return <ImportsPage />;
    case "settings":
      return <SettingsPage />;
    case "shortcuts":
      return <ShortcutsPage />;
    case "guide":
      return (
        <Suspense>
          <GuidePage chapter={route.chapter} />
        </Suspense>
      );
    case "file":
      return (
        <Suspense>
          <FilePage key={`${route.folder}/${route.path}`} route={route} />
        </Suspense>
      );
    case "diff":
      return (
        <Suspense>
          <DiffPage key={`${route.folder}/${route.commit}/${route.file.path}`} route={route} />
        </Suspense>
      );
    default:
      return <NoPage />;
  }
}
