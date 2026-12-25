/** What can be started on a page when several agents are on, the one that starts by default first. */
import { Bot, FileSearch } from "lucide-react";
import { named } from "../../shared/i18n/index.ts";
import type { PageId } from "../../shared/sessions.ts";
import { useApp } from "../context.ts";
import { startReview, startSession } from "../sessions.ts";
import type { MenuAction } from "../vault/use-menu.tsx";

export function useAgentEntries(page: PageId): MenuAction[] {
  const { t, preferences } = useApp();
  const { providers } = preferences;
  return [
    ...providers.map((agent) => ({
      label: t("tool.start_with", named(agent)),
      icon: Bot,
      run: () => void startSession(page, undefined, agent),
    })),
    ...(page !== null && providers.includes("codex")
      ? ["line" as const, { label: t("tool.review_changes"), icon: FileSearch, run: () => void startReview(page) }]
      : []),
  ];
}
