/** The Guide in the language of the app: `docs/guide`, inside the app. Loaded when it is first opened. */
import { useEffect, useMemo, useState } from "react";
import { CHAPTERS, type Chapter } from "../../shared/guide.ts";
import type { Language, Preferences } from "../../shared/preferences.ts";
import { type ChapterText, readChapter } from "./model.ts";

export type Texts = Record<Chapter, ChapterText>;
type Files = Record<string, string>;

const FILES = { en: () => import("./en.ts"), fr: () => import("./fr.ts") };
const loaded = new Map<Language, Files>();

/** The agents that are on. Until the preferences name them, Claude Code alone. */
const agentsOn = (preferences: Preferences & { providers?: readonly string[] }) => preferences.providers;

export function readTexts(files: Files, agents?: readonly string[]): Texts {
  const byName = new Map(Object.entries(files).map(([path, text]) => [path.split("/").at(-1), text]));
  return Object.fromEntries(CHAPTERS.map((one) => [one, readChapter(byName.get(`${one}.md`) ?? "", agents)])) as Texts;
}

export const loadFiles = async (language: Language): Promise<Files> => (await FILES[language]()).default;

/** Null until they are there. */
export function useTexts(preferences: Preferences): Texts | null {
  const { language } = preferences;
  const agents = agentsOn(preferences);
  const [, setLoaded] = useState(loaded.size);
  useEffect(() => {
    if (loaded.has(language)) return;
    void loadFiles(language).then((files) => {
      loaded.set(language, files);
      setLoaded(loaded.size);
    });
  }, [language]);
  const files = loaded.get(language);
  return useMemo(() => files && readTexts(files, agents), [files, agents]) ?? null;
}
