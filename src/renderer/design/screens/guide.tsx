import { Fragment, type ReactNode, useEffect, useRef } from "react";
import { Column, Page } from "../components/page";

type Line = { id: string; title: string };
type GuideScreenProps = {
  head: ReactNode;
  /** Of the list of chapters. */
  label: string;
  /** The chapters, by what one comes for. */
  groups: { title: string; chapters: Line[] }[];
  current: string;
  /** Of the current chapter, under its name. */
  sections: Line[];
  section?: string | undefined;
  onChapter: (id: string) => void;
  onSection: (id: string) => void;
  /** The way to the next chapter. */
  after?: ReactNode;
  children: ReactNode;
};

/** The Guide: its chapters at the left, as the sections of the settings, and the text of one. */
export function GuideScreen(props: GuideScreenProps) {
  const { head, label, groups, current, sections, section, onChapter, onSection, after, children } = props;
  const nav = useRef<HTMLElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: when another one is read
  useEffect(() => {
    nav.current?.querySelector("[aria-current=location]")?.scrollIntoView({ block: "nearest" });
  }, [section]);
  return (
    <Page head={head}>
      <div className="a-columns a-settings a-guide">
        <nav className="a-column a-settings-nav a-guide-nav" aria-label={label} ref={nav}>
          {groups.map((group) => (
            <div key={group.title}>
              <p>{group.title}</p>
              {group.chapters.map(({ id, title }) => (
                <Fragment key={id}>
                  <button
                    type="button"
                    aria-current={id === current ? "page" : undefined}
                    onClick={() => onChapter(id)}
                  >
                    {title}
                  </button>
                  {id === current &&
                    sections.map((one) => (
                      <button
                        key={one.id}
                        type="button"
                        className="a-guide-section"
                        aria-current={one.id === section ? "location" : undefined}
                        onClick={() => onSection(one.id)}
                      >
                        {one.title}
                      </button>
                    ))}
                </Fragment>
              ))}
            </div>
          ))}
        </nav>
        <Column scroll className="a-guide-text">
          <article>
            {children}
            {after && <footer>{after}</footer>}
          </article>
        </Column>
      </div>
    </Page>
  );
}
