/** The words and marks of a history, from what git says. */
import type { Commit, Refs } from "../../core/git/log.ts";
import type { Translate } from "../../shared/i18n/index.ts";
import type { Ref } from "../design/index.ts";

export const short = (id: string) => id.slice(0, 7);

/** The path git filters by, from the repository's root: the folder's own history by default. */
export function rootPath(prefix: string, path: string | null): string | null {
  return path === null ? null : [prefix, path].filter(Boolean).join("/") || null;
}

/** A path of the repository as the folder names it; null when it is not in it. */
export function inFolder(prefix: string, path: string): string | null {
  if (!prefix) return path;
  return path.startsWith(`${prefix}/`) ? path.slice(prefix.length + 1) : null;
}

/** A branch and its upstream on the same commit are one chip; the current branch comes first. */
export function chipsOf(t: Translate, commit: Commit, { branch, upstreams }: Refs): Ref[] {
  const remotes = new Set(commit.refs.filter(({ kind }) => kind === "remote").map(({ name }) => name));
  const merged = new Set<string>();
  const chips = commit.refs.map(({ kind, name }): Ref => {
    const upstream = kind === "branch" ? upstreams[name] : undefined;
    const together = upstream !== undefined && remotes.has(upstream);
    if (together) merged.add(upstream);
    return {
      name,
      kind,
      ...(kind === "branch" && name === branch && { head: true }),
      ...(together && { upstream: t("commits.with_upstream", { branch: name, upstream }) }),
    };
  });
  return chips
    .filter(({ kind, name }) => kind !== "remote" || !merged.has(name))
    .sort((a, b) => Number(b.head ?? false) - Number(a.head ?? false));
}

/** The end of a long path: what tells it from the others. */
export function shortPath(path: string, most = 36): string {
  if (path.length <= most) return path;
  const tail = path.slice(-most);
  const cut = tail.indexOf("/");
  return `…${cut === -1 ? tail : tail.slice(cut)}`;
}
