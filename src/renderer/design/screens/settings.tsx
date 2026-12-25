import { CircleAlert, CircleCheck, CircleDashed } from "lucide-react";
import { type ReactNode, useLayoutEffect, useRef } from "react";
import { Icon } from "../components/controls";
import { Column, Page } from "../components/page";

type SettingsPageProps = {
  head: ReactNode;
  sections: { id: string; title: string }[];
  /** The section at the top of the view, followed by the app while scrolling. */
  current: string;
  onSection: (id: string) => void;
  children: ReactNode;
};

export function SettingsPage({ head, sections, current, onSection, children }: SettingsPageProps) {
  return (
    <Page head={head}>
      <div className="a-columns a-settings">
        <nav className="a-column a-settings-nav">
          {sections.map((section) => (
            <button
              key={section.id}
              type="button"
              aria-current={section.id === current || undefined}
              onClick={() => onSection(section.id)}
            >
              {section.title}
            </button>
          ))}
        </nav>
        <Column scroll className="a-settings-list">
          {children}
        </Column>
      </div>
    </Page>
  );
}

type SettingsSectionProps = { id: string; title: string; hint?: string; children: ReactNode };

export function SettingsSection({ id, title, hint, children }: SettingsSectionProps) {
  return (
    <section className="a-settings-section" id={`settings-${id}`} aria-label={title}>
      <div className="a-settings-about">
        <h2>{title}</h2>
        {hint && <p>{hint}</p>}
      </div>
      <div>{children}</div>
    </section>
  );
}

const CHECK_ICON = { done: CircleCheck, missing: CircleAlert, unknown: CircleDashed };

type SettingProps = {
  label: string;
  hint?: ReactNode;
  /** For a line that checks something, like Ready for Claude Code. */
  check?: keyof typeof CHECK_ICON;
  /** A picture of what the line is about. */
  lead?: ReactNode;
  /** It names what the rows under it are about. */
  heading?: boolean;
  children?: ReactNode;
  /** A long text the row opens, under it and as wide as the section. */
  below?: ReactNode;
};

export function Setting({ label, hint, check, lead, heading, children, below }: SettingProps) {
  return (
    <div className="a-setting" data-heading={heading}>
      <div className="a-setting-lead" data-state={check}>
        {check && <Icon of={CHECK_ICON[check]} />}
        {lead}
        <div>
          {heading ? <h3>{label}</h3> : <div>{label}</div>}
          {hint && <div className="a-setting-hint">{hint}</div>}
        </div>
      </div>
      {children && <div className="a-setting-control">{children}</div>}
      {below && <div className="a-setting-below">{below}</div>}
    </div>
  );
}

/** A command, or what one printed. `follow`: its end stays in view until the reader scrolls up. */
export function CodeBox({ label, text, follow }: { label: string; text: string; follow?: boolean }) {
  const box = useRef<HTMLElement>(null);
  const atEnd = useRef(true);
  // biome-ignore lint/correctness/useExhaustiveDependencies: when it grows
  useLayoutEffect(() => {
    if (follow && atEnd.current && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [follow, text]);
  return (
    <section
      ref={box}
      className="a-code-box"
      aria-label={label}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls
      tabIndex={0}
      onScroll={({ currentTarget: at }) => {
        atEnd.current = at.scrollHeight - at.scrollTop - at.clientHeight < 8;
      }}
    >
      {text}
    </section>
  );
}
