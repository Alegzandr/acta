import {
  ArrowLeft,
  ArrowRight,
  Bot,
  CircleAlert,
  type LucideIcon,
  Play,
  Puzzle,
  RotateCw,
  Square,
  X,
} from "lucide-react";
import type { ReactNode } from "react";
import { useState } from "react";
import { Button, Icon, IconButton, TextField, tip } from "../components/controls";
import { ToolView } from "../components/files";
import { useStrings } from "../strings";

type BrowserViewProps = {
  address: string;
  canBack: boolean;
  canForward: boolean;
  /** False for an address that is not opened here: it stays in the field. */
  onGo: (address: string) => Promise<boolean>;
  onBack: () => void;
  onForward: () => void;
  onReload: () => void;
  /** Absent while no session drives it. */
  driver?: { stopped: boolean; agent?: string; onToggle: () => void };
  more?: ReactNode;
  /** The last thing the agent did here, or that it was stopped. */
  activity?: string;
  /** The agent hands over: sign in, a choice, a captcha. */
  handoff?: { message: string; agent?: string; onDone: () => void };
  /** What an extension shows beside the page, or over it. */
  panel?: { title: string; onClose: () => void } | undefined;
  /** The web view's place, or a PageState when there is none. */
  children: ReactNode;
};

/** The agents' browser. The person can use it at any time. */
export function BrowserView(props: BrowserViewProps) {
  const t = useStrings();
  const { driver, handoff, activity } = props;
  const named = (agent?: string) => (agent ? { agent, Agent: agent } : undefined);
  const [typed, setTyped] = useState<string | null>(null);
  const [refused, setRefused] = useState(false);
  const type = (text: string | null) => {
    setTyped(text);
    setRefused(false);
  };
  return (
    <ToolView
      tools={
        <>
          <IconButton compact icon={ArrowLeft} label={t("cmd.back")} disabled={!props.canBack} onClick={props.onBack} />
          <IconButton
            compact
            icon={ArrowRight}
            label={t("cmd.forward")}
            disabled={!props.canForward}
            onClick={props.onForward}
          />
          <IconButton
            compact
            icon={RotateCw}
            label={t("chat.reload")}
            disabled={!props.address}
            onClick={props.onReload}
          />
          <TextField
            aria-label={t("browser.address")}
            invalid={refused}
            placeholder={t("browser.address")}
            value={typed ?? props.address}
            onFocus={(e) => e.target.select()}
            onChange={(e) => type(e.target.value)}
            onBlur={() => type(null)}
            onKeyDown={(e) => {
              const field = e.currentTarget;
              if (e.key === "Escape") type(null);
              if (e.key === "Enter" && field.value.trim()) {
                void props.onGo(field.value).then((opened) => (opened ? field.blur() : setRefused(true)));
              }
            }}
          />
          {driver && (
            <IconButton
              compact
              icon={driver.stopped ? Play : Square}
              label={t(driver.stopped ? "browser.resume" : "browser.stop", named(driver.agent))}
              onClick={driver.onToggle}
            />
          )}
          {props.more}
        </>
      }
    >
      <div className="a-browser">
        {refused && (
          <div className="a-browser-line" data-refused role="alert">
            <Icon of={CircleAlert} />
            <span>{t("browser.address_refused")}</span>
          </div>
        )}
        {handoff ? (
          <div className="a-browser-line" data-handoff role="status">
            <Icon of={Bot} />
            <span>{t("browser.handoff", { ...named(handoff.agent), message: handoff.message })}</span>
            <Button compact variant="primary" onClick={handoff.onDone}>
              {t("browser.done")}
            </Button>
          </div>
        ) : (
          activity && (
            <div className="a-browser-line">
              <Icon of={Bot} />
              <span className="a-truncate">{activity}</span>
            </div>
          )
        )}
        {props.panel && (
          <div className="a-browser-line">
            <Icon of={Puzzle} />
            <span className="a-truncate">{props.panel.title}</span>
            <IconButton compact icon={X} label={t("browser.panel.close")} onClick={props.panel.onClose} />
          </div>
        )}
        <div className="a-browser-page">{props.children}</div>
      </div>
    </ToolView>
  );
}

type ToolChoiceProps = {
  icon: LucideIcon;
  label: string;
  /** Absent: the icon says enough. */
  text?: string | undefined;
  onOpen: (at: HTMLElement) => void;
};

/** What is chosen now, in a bar: it opens the menu of the others. Its text goes first when room is short. */
export function ToolChoice({ icon, label, text, onOpen }: ToolChoiceProps) {
  return (
    <button
      type="button"
      className="a-tool-choice"
      aria-label={label}
      aria-haspopup="menu"
      onClick={(e) => onOpen(e.currentTarget)}
      {...tip(label)}
    >
      <Icon of={icon} />
      {text && <span className="a-truncate">{text}</span>}
    </button>
  );
}

/** An extension's own picture, or a piece of puzzle. */
export function ExtensionIcon({ icon }: { icon: string | null }) {
  return icon ? <img className="a-extension-icon" src={icon} alt="" /> : <Icon of={Puzzle} />;
}

type ToolExtensionProps = {
  icon: string | null;
  title: string;
  /** A word or a number of its own. */
  badge: string;
  enabled: boolean;
  /** Its panel is open. */
  pressed: boolean;
  onPress: () => void;
};

export function ToolExtension({ icon, title, badge, enabled, pressed, onPress }: ToolExtensionProps) {
  const label = badge ? `${title} (${badge})` : title;
  return (
    <button
      type="button"
      className="a-tool-extension"
      aria-label={label}
      aria-pressed={pressed}
      aria-disabled={!enabled || undefined}
      onClick={() => enabled && onPress()}
      {...tip(label)}
    >
      <ExtensionIcon icon={icon} />
      {badge && <span aria-hidden>{badge}</span>}
    </button>
  );
}
