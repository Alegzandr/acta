import { ArrowLeft, ArrowRight, Bot, CircleAlert, Play, RotateCw, Square } from "lucide-react";
import type { ReactNode } from "react";
import { useState } from "react";
import { Button, Icon, IconButton, TextField } from "../components/controls";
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
        <div className="a-browser-page">{props.children}</div>
      </div>
    </ToolView>
  );
}
