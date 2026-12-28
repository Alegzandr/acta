/** The Guide (docs/design/components-app.md 5): how to use Acta, chapter by chapter, inside the app. */
import { ArrowRight, BookMarked, List } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { CHAPTERS, type Chapter, GUIDE_GROUPS, type GuideGroup } from "../../shared/guide.ts";
import { shownKeys } from "../commands/keys.ts";
import { useCommands } from "../commands/use-commands.ts";
import { useApp } from "../context.ts";
import { Button, GuideScreen, PageHead } from "../design/index.ts";
import { useOutline } from "../knowledge/outline.ts";
import { Markdown } from "../markdown.tsx";
import { pick } from "../pick.tsx";
import { forgetPlace } from "../workbench/kept-place.ts";
import { chapterAt, chordIn } from "./model.ts";
import { readingChapter, wantedHeading } from "./open.ts";
import { type Texts, useTexts } from "./texts.ts";

export function GuidePage({ chapter }: { chapter: Chapter }) {
  const texts = useTexts(useApp().preferences);
  return texts && <ChapterPage chapter={chapter} texts={texts} />;
}

function ChapterPage({ chapter, texts }: { chapter: Chapter; texts: Texts }) {
  const { t, go, info, preferences } = useApp();
  const { language } = preferences;
  const text = useRef<HTMLDivElement>(null);
  const { headings, current, onGo } = useOutline(text, true);
  const { title, body } = texts[chapter];
  const after = CHAPTERS[CHAPTERS.indexOf(chapter) + 1];
  useEffect(() => readingChapter(chapter), [chapter]);

  const wanted = wantedHeading.use();
  const anchor = wanted?.chapter === chapter ? wanted : null;
  useEffect(() => {
    if (anchor) wantedHeading.set(null);
  }, [anchor]);
  // Another chapter starts at its top. One that comes back is then put where it was left, by the workbench.
  // biome-ignore lint/correctness/useExhaustiveDependencies: at each chapter
  useLayoutEffect(() => {
    // The column scrolls, or the page where it is low or narrow.
    for (const scroller of [".a-guide-text", ".a-page-frame"]) text.current?.closest(scroller)?.scrollTo({ top: 0 });
  }, [chapter]);

  const open = (to: Chapter) => go({ page: "guide", chapter: to });
  const chooseHeading = () =>
    pick({
      label: t("doc.go_heading"),
      rows: headings.map(({ id, title, depth }) => ({
        ...{ id, icon: BookMarked, title: `${"\u2003".repeat(depth)}${title}` },
      })),
      onPick: onGo,
    });
  const chooseChapter = () =>
    pick({
      label: t("guide.chapters"),
      rows: CHAPTERS.map((id) => ({ id, icon: BookMarked, title: texts[id].title })),
      onPick: (id) => open(id as Chapter),
    });
  useCommands({ "kb.go_heading": { run: chooseHeading, disabled: headings.length === 0 } });

  const keys = useMemo(() => {
    const look = { mac: info.platform === "darwin", language };
    return (code: string) => {
      const chord = chordIn(code);
      return chord && shownKeys(chord, look);
    };
  }, [info.platform, language]);
  // The section being read: that of its last heading of the first level.
  const at = headings.findIndex(({ id }) => id === current);
  const section = headings.slice(0, at + 1).findLast(({ depth }) => depth === 0)?.id;
  return (
    <GuideScreen
      head={
        <PageHead
          title={title}
          actions={
            <Button icon={List} data-narrow onClick={chooseChapter}>
              {t("guide.chapters")}
            </Button>
          }
        />
      }
      label={t("guide.chapters")}
      groups={(Object.keys(GUIDE_GROUPS) as GuideGroup[]).map((group) => ({
        title: t(`guide.group.${group}`),
        chapters: GUIDE_GROUPS[group].map((id) => ({ id, title: texts[id].title })),
      }))}
      current={chapter}
      sections={headings.filter(({ depth }) => depth === 0)}
      section={section}
      onChapter={(id) => open(id as Chapter)}
      onSection={onGo}
      after={
        after && (
          <Button icon={ArrowRight} onClick={() => open(after)}>
            {t("guide.next", { title: texts[after].title })}
          </Button>
        )
      }
    >
      <div ref={text}>
        <Markdown
          text={body}
          role="document"
          keys={keys}
          goTo={anchor?.anchor}
          onOpenPath={(link) => {
            const to = chapterAt(link);
            if (!to) return;
            if (to.anchor) {
              forgetPlace({ page: "guide", chapter: to.chapter });
              wantedHeading.set({ chapter: to.chapter, anchor: to.anchor });
            }
            open(to.chapter);
          }}
        />
      </div>
    </GuideScreen>
  );
}
