/** The plan's limits in the status bar, as each agent last reported them. Nothing before it did, nor once a window has reset. */
import { Gauge } from "lucide-react";
import { useEffect, useReducer } from "react";
import type { UsageWindow } from "../core/claude/usage.ts";
import { clockTime, isSameDay, percent, shortWeekday } from "../shared/i18n/time.ts";
import { ABOUT, type Provider } from "../shared/providers.ts";
import { useApp } from "./context.ts";
import { StatusItem } from "./design/index.ts";
import { useSessions } from "./sessions.ts";

const HIGH = 80;

export function UsageStatus() {
  const { t, preferences } = useApp();
  const { language } = preferences;
  const { usage } = useSessions();
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const now = Date.now();
  const windows = preferences.providers.flatMap((agent) =>
    (["five_hour", "seven_day"] as const).flatMap((name) => {
      if (preferences.hideUsage) return [];
      const window: UsageWindow | null | undefined = usage[agent]?.[name];
      const resetsAt = (window?.resets_at ?? 0) * 1000;
      return window && resetsAt > now ? [{ agent, name, used: Math.round(window.used), resetsAt }] : [];
    }),
  );
  const of = (agent: Provider, text: string) =>
    preferences.providers.length > 1 ? t("usage.of", { agent: ABOUT[agent].short, text }) : text;
  const next = windows.length > 0 ? Math.min(...windows.map(({ resetsAt }) => resetsAt)) : null;
  useEffect(() => {
    if (next === null) return;
    const timer = setTimeout(redraw, next - Date.now());
    return () => clearTimeout(timer);
  }, [next]);

  return windows.map(({ agent, name, used, resetsAt }) => {
    const shown = { percent: percent(language, used) };
    const time = clockTime(resetsAt);
    const resets = isSameDay(resetsAt, now)
      ? t("usage.resets_at", { time })
      : t("usage.resets_on", { day: shortWeekday(language, resetsAt), time });
    return (
      <StatusItem
        key={`${agent} ${name}`}
        icon={Gauge}
        gives="usage"
        tone={used > HIGH ? "warning" : undefined}
        tooltip={of(agent, `${t(`usage.${name}.tip`, shown)}, ${resets}`)}
      >
        {of(agent, t(`usage.${name}`, shown))}
      </StatusItem>
    );
  });
}
