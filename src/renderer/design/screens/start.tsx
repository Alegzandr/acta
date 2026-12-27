import { Check, Circle, FolderOpen } from "lucide-react";
import type { ReactNode } from "react";
import { Button, Icon, Kbd } from "../components/controls";
import { Item, Region } from "../components/page";
import { useStrings } from "../strings";

type FirstRunProps = {
  /** What comes after, in order. Not steps to tick: nothing is done yet. */
  then: { title: string; keys?: string }[];
  keys: string;
  onChoose: () => void;
  /** Which agent one works with, while that is still to be said. */
  agent?: ReactNode;
  /** A project without a folder, and import for someone who already has an Acta. */
  other?: ReactNode;
  /** Under it: what the agent still needs on this computer. A project can start without it. */
  missing?: ReactNode;
};

/** The window before there is a project: one thing to do. */
export function FirstRun({ then, keys, onChoose, agent, other, missing }: FirstRunProps) {
  const t = useStrings();
  return (
    <main className="a-first">
      <div className="a-first-column">
        <h1 className="a-title">{t("firstrun.title")}</h1>
        <p className="a-first-text">{t("firstrun.body")}</p>
        {agent && <div className="a-first-agent">{agent}</div>}
        <div className="a-first-actions">
          <Button variant="primary" icon={FolderOpen} onClick={onChoose} autoFocus>
            {t("firstrun.choose")}
          </Button>
          <Kbd keys={keys} />
          {other}
        </div>
        {missing && <section className="a-first-missing">{missing}</section>}
        <h2 className="a-first-then">{t("firstrun.then")}</h2>
        <ol>
          {then.map((step) => (
            <li key={step.title}>
              <span className="a-truncate">{step.title}</span>
              {step.keys && <Kbd keys={step.keys} />}
            </li>
          ))}
        </ol>
      </div>
    </main>
  );
}

type KeyLossProps = {
  /** Why it cannot be read, in the words of this system. */
  body: string;
  file: string;
  /** The name the file keeps if one starts empty. */
  keptAs: string;
  /** The date of a snapshot that can still be read. */
  snapshot: string | null;
  onSnapshot: () => void;
  onImport: () => void;
  onStartEmpty: () => void;
  onRetry?: () => void;
  onReset?: () => void;
};

/** The database is there and its key is not. Nothing has been changed. */
export function KeyLoss(props: KeyLossProps) {
  const { body, file, keptAs, snapshot, onSnapshot, onImport, onStartEmpty, onRetry, onReset } = props;
  const t = useStrings();
  return (
    <main className="a-first">
      <div className="a-first-column">
        <h1 className="a-title">{t("keyloss.title")}</h1>
        <p className="a-first-text">{body}</p>
        <p className="a-first-file">
          {t("keyloss.untouched")}
          <code>{file}</code>
        </p>
        <div className="a-first-actions">
          {snapshot !== null && (
            <Button variant="primary" onClick={onSnapshot} autoFocus>
              {t("keyloss.snapshot")}
            </Button>
          )}
          <Button variant={snapshot === null ? "primary" : undefined} onClick={onImport} autoFocus={snapshot === null}>
            {t("keyloss.import")}
          </Button>
          {onRetry && <Button onClick={onRetry}>{t("common.try_again")}</Button>}
        </div>
        <p className="a-first-note">
          {snapshot === null
            ? t("keyloss.limit", { file: keptAs })
            : t("keyloss.limit.snapshot", { datetime: snapshot, file: keptAs })}
        </p>
        <div className="a-first-actions">
          <Button onClick={onStartEmpty}>{t("keyloss.start_empty")}</Button>
          {onReset && (
            <Button variant="ghost" onClick={onReset}>
              {t("settings.reset")}
            </Button>
          )}
        </div>
      </div>
    </main>
  );
}

type OpenFailedProps = { onRetry: () => void; onShowLog: () => void };

/** The database could not be opened, for a reason that may pass. Nothing has been changed. */
export function OpenFailed({ onRetry, onShowLog }: OpenFailedProps) {
  const t = useStrings();
  return (
    <main className="a-first">
      <div className="a-first-column">
        <h1 className="a-title">{t("openfail.title")}</h1>
        <p className="a-first-text">{t("openfail.body")}</p>
        <div className="a-first-actions">
          <Button variant="primary" onClick={onRetry} autoFocus>
            {t("common.try_again")}
          </Button>
          <Button onClick={onShowLog}>{t("openfail.show_log")}</Button>
        </div>
      </div>
    </main>
  );
}

export type StartStep = { id: string; title: string; hint?: string; keys?: string; done: boolean; onOpen: () => void };

/** The Overview's place while the project has no topic. A step is the row itself. */
export function GettingStarted({ steps }: { steps: StartStep[] }) {
  const t = useStrings();
  return (
    <Region title={t("onboarding.title")}>
      <div className="a-items">
        {steps.map((step) =>
          step.done ? (
            <div key={step.id} className="a-step-done">
              <Icon of={Check} />
              {step.title}
            </div>
          ) : (
            <Item
              key={step.id}
              icon={Circle}
              text={step.title}
              detail={step.hint}
              detailWraps
              end={step.keys && <Kbd keys={step.keys} />}
              onOpen={step.onOpen}
            />
          ),
        )}
      </div>
    </Region>
  );
}
