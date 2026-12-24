import type { Key, Translate } from "../shared/i18n/index.ts";
import { type PageId, parsePage } from "../shared/sessions.ts";
import { useQuery } from "./data.ts";

/** The titles of the pages sessions belong to, closed topics included. */
export function useTitles(): (page: PageId) => string {
  const { data } = useQuery("records.trees", null);
  return (page) => {
    const owner = parsePage(page);
    if (!owner || !data) return "";
    const { level, id } = owner;
    if (level === "project") return data.find(({ project }) => project.id === id)?.project.title ?? "";
    const epics = data.flatMap((tree) => tree.epics);
    if (level === "epic") return epics.find(({ epic }) => epic.id === id)?.epic.title ?? "";
    const topics = [...data.flatMap((tree) => tree.looseTopics), ...epics.flatMap((group) => group.topics)];
    return topics.find((topic) => topic.id === id)?.title ?? "";
  };
}

/** "Topic T-42 Embed the terminal". */
export function ownerLabel(t: Translate, page: PageId, title: string): string {
  const owner = parsePage(page);
  return owner ? t(`level.${owner.level}`, { name: `${page} ${title}`.trim() }) : "";
}

/** The level inside a sentence: "topic". */
export function levelWord(t: Translate, page: PageId): string {
  const owner = parsePage(page);
  return owner
    ? t(`level.${owner.level}` satisfies Key, { name: "" })
        .trim()
        .toLowerCase()
    : "";
}
