/**
 * What git and the running sessions add to the knowledge pages. It is asked
 * for once the entries are shown: a slow disk only makes its marks late.
 */
import { GitCache, type GitFlag, gitFacts } from "./agent/git-flags.ts";
import { ALSO_OPEN_MS, askPresence } from "./agent/place.ts";
import { inspect } from "./git/info.ts";
import { type Owner, ownerId } from "./model.ts";
import { allFolders } from "./store/folders.ts";
import { entry } from "./store/kb.ts";
import { entriesUnder } from "./store/kb-page.ts";
import type { KbBlob } from "./store/kb-states.ts";
import type { Store } from "./store/store.ts";

const git = new GitCache();

async function flagsOf(store: Store, id: number): Promise<GitFlag[]> {
  const facts = gitFacts(store, id);
  return facts ? git.flags(facts) : [];
}

type Flags = Record<number, GitFlag[]>;

async function scan(store: Store, owner: Owner): Promise<Flags> {
  // Gathered first: an entry may go while git answers for another.
  const asked = entriesUnder(store, owner, "live").flatMap(({ id }) => {
    const facts = gitFacts(store, id);
    return facts ? [{ id, facts }] : [];
  });
  const flags = await git.flagsOfAll(asked.map(({ facts }) => facts));
  return Object.fromEntries(asked.map(({ id }, i) => [id, flags[i] ?? []] as const).filter(([, of]) => of.length > 0));
}

/** By store and owner: the scan that runs, and the one that follows it for all who asked meanwhile. */
const scans = new WeakMap<Store, Map<string, { now: Promise<Flags>; next: Promise<Flags> | null }>>();

/** The live entries under an owner that git says something of, by id. One scan at a time, however often it is asked. */
function gitFlags(store: Store, { owner }: { owner: Owner }): Promise<Flags> {
  const own = scans.get(store) ?? new Map();
  scans.set(store, own);
  const key = ownerId(owner);
  const start = (): Promise<Flags> => {
    const now = scan(store, owner);
    const running = { now, next: null };
    own.set(key, running);
    const end = () => {
      if (own.get(key) === running && !running.next) own.delete(key);
    };
    now.then(end, end);
    return now;
  };
  const running = own.get(key);
  if (!running) return start();
  running.next ??= running.now.then(start, start);
  return running.next;
}

export interface KbAround {
  flags: GitFlag[];
  /** The default branches of the project's repositories: an entry written there does not say so. */
  defaults: string[];
  /** The topic (`T-51`) each running session works on, by the session's id. */
  sessions: Record<string, string>;
  /** Another session read or wrote the entry in the last minutes. */
  alsoOpen: { session: string; worksOn: string | null; at: number } | null;
}

async function around(store: Store, { id }: { id: number }): Promise<KbAround> {
  const { projectId } = entry(store, id);
  const dirs = allFolders(store).filter((folder) => folder.projectId === projectId);
  const now = Date.now();
  const presence = askPresence(store, (asked) => ({
    live: asked.live(now),
    touched: asked.kbTouchedElsewhere(null, id, now - ALSO_OPEN_MS, now)[0],
  }));
  const infos = await Promise.all(dirs.map(({ path }) => inspect(path)));
  const { touched } = presence ?? {};
  return {
    flags: await flagsOf(store, id),
    defaults: [...new Set(infos.flatMap((info) => info?.defaultBranch ?? []))],
    sessions: Object.fromEntries(
      (presence?.live ?? []).flatMap(({ id: session, worksOn }) =>
        worksOn?.startsWith("T-") ? [[session, worksOn]] : [],
      ),
    ),
    alsoOpen: touched ? { session: touched.id, worksOn: touched.worksOn, at: touched.at } : null,
  };
}

/** The files an entry names as they are now: what marking it as still true records. */
async function blobs(store: Store, { id }: { id: number }): Promise<KbBlob[]> {
  const facts = gitFacts(store, id);
  return facts ? git.currentBlobs(facts) : [];
}

export const kbAround = { "kb.gitFlags": gitFlags, "kb.around": around, "kb.blobs": blobs };
