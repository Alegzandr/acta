/** Looks on the disk for the files a text names, so that only those that are there become links. */
import { use, useEffect } from "react";
import type { NamedFile } from "../../shared/named-files.ts";
import { parsePage } from "../../shared/sessions.ts";
import { TabContext } from "../commands/use-commands.ts";
import { useApp } from "../context.ts";
import { call, useQuery } from "../data.ts";
import type { FileTarget } from "../markdown/render.ts";
import { sessionPageOf } from "../session-page.ts";
import { routeOf } from "../workbench/bench.ts";

type Found = Record<string, { folder: number; path: string }>;

/** A page holds dozens of texts, drawn together: they ask once, by the folders they look in. */
const asking = new Map<string, { paths: Set<string>; answer: Promise<Found> }>();

function look(folders: number[], paths: string[]): Promise<Found> {
  const key = folders.join();
  let batch = asking.get(key);
  if (!batch) {
    const all = new Set<string>();
    const answer = Promise.resolve().then(async () => {
      asking.delete(key);
      const result = await call("files.named", { folders, paths: [...all] });
      return "ok" in result ? result.ok : {};
    });
    batch = { paths: all, answer };
    asking.set(key, batch);
  }
  for (const path of paths) batch.paths.add(path);
  return batch.answer;
}

interface Props {
  projectId: number;
  names: NamedFile[];
  onFound(files: ReadonlyMap<string, FileTarget> | undefined): void;
}

/** It draws nothing, and is there only while the text may name some. */
export function NamedPaths({ projectId, names, onFound }: Props) {
  const { route } = useApp();
  const tab = use(TabContext);
  // A topic may have a folder of its own.
  const page = sessionPageOf(tab === null ? route : routeOf(tab)) ?? `P-${projectId}`;
  const { data } = useQuery("folders.visible", { owner: parsePage(page) ?? { level: "project", id: projectId } });
  useEffect(() => {
    if (!data) return;
    const folders = data.toSorted((a, b) => Number(b.active) - Number(a.active)).map(({ folder }) => folder.id);
    if (folders.length === 0) return onFound(undefined);
    let stale = false;
    let last = "";
    const paths = names.map(({ path }) => path);
    const ask = async () => {
      const found = await look(folders, paths);
      const now = JSON.stringify(paths.map((path) => found[path]));
      if (stale || now === last) return;
      last = now;
      const files = names.flatMap(({ text, path, line }): [string, FileTarget][] => {
        const file = found[path];
        return file ? [[text, { ...file, line, from: page }]] : [];
      });
      onFound(files.length > 0 ? new Map(files) : undefined);
    };
    void ask();
    // Files came and went meanwhile, without a word.
    window.addEventListener("focus", ask);
    return () => {
      stale = true;
      window.removeEventListener("focus", ask);
    };
  }, [data, names, page, onFound]);
  return null;
}
