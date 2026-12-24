import { Bot } from "lucide-react";
import type { SessionState } from "../shared/sessions.ts";
import { useApp } from "./context.ts";
import { Icon, tip } from "./design/index.ts";
import "./session-glyph.css";

/** Claude Code on a page: the colour says its state, the tooltip says it in words. */
export function SessionGlyph({ state, count = 1 }: { state: SessionState; count?: number }) {
  const { t } = useApp();
  const text = count > 1 ? t("sessions.here.many", { n: count }) : t(`sessions.here.${state}`);
  return (
    <span className="s-glyph" data-state={state} {...tip(text)}>
      <Icon of={Bot} size={14} />
      <span className="a-visually-hidden">{text}</span>
    </span>
  );
}
