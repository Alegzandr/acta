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
  /** Import, for someone who already has an Acta. */
  other?: ReactNode;
};

/** The window before there is a project: one thing to do. */
export function FirstRun({ then, keys, onChoose, other }: FirstRunProps) {
  const t = useStrings();
  return (
    <main className="a-first">
      <div className="a-first-column">
        <h1 className="a-title">{t("firstrun.title")}</h1>
        <p className="a-first-text">{t("firstrun.body")}</p>
        <div className="a-first-actions">
          <Button variant="primary" icon={FolderOpen} onClick={onChoose} autoFocus>
            {t("firstrun.choose")}
          </Button>
          <Kbd keys={keys} />
          {other}
        </div>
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
