import { Bot } from "lucide-react";
import { named } from "../shared/i18n/index.ts";
import type { Provider } from "../shared/providers.ts";
import type { SessionState } from "../shared/sessions.ts";
import { useApp } from "./context.ts";
import { Icon, tip } from "./design/index.ts";
import "./session-glyph.css";

interface Props {
  state: SessionState;
  count?: number;
  /** Named when it is the only one there. */
  agent?: Provider | null;
}

/** The agents on a page: the colour says its state, the tooltip says it in words. */
export function SessionGlyph({ state, count = 1, agent }: Props) {
  const { t } = useApp();
  const about = agent ? named(agent) : undefined;
  const text = count > 1 ? t("sessions.here.many", { ...about, n: count }) : t(`sessions.here.${state}`, about);
  return (
    <span className="s-glyph" data-state={state} {...tip(text)}>
      <Icon of={Bot} />
      <span className="a-visually-hidden">{text}</span>
    </span>
  );
}
