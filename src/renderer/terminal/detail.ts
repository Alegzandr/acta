import type { Translate } from "../../shared/i18n/index.ts";
import { clockTime, dateText, dayTitle } from "../../shared/i18n/time.ts";
import type { Language } from "../../shared/preferences.ts";
import type { LiveSession } from "../../shared/sessions.ts";

/** "since 14:05, last: Edit store.ts, in Acta's terminal". */
export function detail(t: Translate, language: Language, session: LiveSession, now = Date.now()): string {
  const { startedAt, activity, tool, launch } = session;
  const time = clockTime(startedAt);
  const today = dayTitle(language, startedAt, now) === dayTitle(language, now, now);
  const parts = [
    t("sessions.since", {
      time: today ? time : t("time.datetime", { date: dateText(language, new Date(startedAt)), time }),
    }),
  ];
  if (activity) parts.push(t("sessions.last", { activity }));
  else if (tool) parts.push(t("sessions.last_tool", { tool }));
  parts.push(t(launch === null ? "sessions.outside" : "sessions.in_acta"));
  return parts.join(", ");
}
