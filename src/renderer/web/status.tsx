import { Globe } from "lucide-react";
import { named } from "../../shared/i18n/index.ts";
import { parsePage } from "../../shared/sessions.ts";
import { useApp } from "../context.ts";
import { StatusItem } from "../design/index.ts";
import { useSessionPage } from "../session-page.ts";
import { bench, isShown, windowed } from "../workbench/bench.ts";
import { focusView } from "../workbench/focus.ts";
import { select, useOwn, web } from "./store.ts";

/** An agent waits for the user in a browser that is not on screen. A click goes there. */
export function HandoffStatus() {
  const { t, go } = useApp();
  bench.use();
  windowed.use();
  const page = useSessionPage();
  const { shown } = useOwn("browser", page);
  const seen = isShown("agent_browser") ? shown?.key : undefined;
  const waiting = web.use().instances.find((i) => i.handoff !== null && i.key !== seen);
  const owner = parsePage(waiting?.page);
  if (!waiting?.handoff || !owner) return null;
  const about = waiting.driver ? named(waiting.driver.agent) : undefined;
  return (
    <StatusItem
      icon={Globe}
      tone="warning"
      tooltip={t("browser.handoff", { ...about, message: waiting.handoff })}
      onClick={() => {
        select(waiting, waiting.key);
        if (waiting.page !== page) go({ page: owner.level, id: owner.id });
        focusView("agent_browser");
      }}
    >
      {t("browser.act.waiting", about)}
    </StatusItem>
  );
}
