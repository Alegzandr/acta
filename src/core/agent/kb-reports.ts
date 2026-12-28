/** `acta kb check` and `acta kb quality` (ADR 0015, 3 and 8). */
import { invalid } from "../error.ts";
import { type KbPairKind, shortId } from "../model.ts";
import { entry, rollup } from "../store/kb.ts";
import { qualityReport } from "../store/kb-log.ts";
import { check, pairKindOf, pairsOf, recordPair } from "../store/kb-pairs.ts";
import { project } from "../store/records.ts";
import { MS_PER_DAY } from "../time.ts";
import { type Agent, idOf, inReach, projectOf } from "./agent.ts";
import { BUDGET, finish, fitting, plural } from "./render.ts";

function projectArg(agent: Agent, text: string | undefined): number {
  if (text === undefined) return projectOf(agent);
  const id = idOf("project", text);
  if (id === null) throw invalid("project must be P-n");
  return inReach(agent, { level: "project", id: project(agent.store, id).id }).id;
}

const PAGE = 100;

/** Checks each live memory of a project against the others. No entry changes, and pairs kept apart stay so. */
export function scanKb(agent: Agent, projectText: string | undefined): string {
  const { store, session } = agent;
  const projectId = projectArg(agent, projectText);
  const ids: number[] = [];
  for (;;) {
    const { items, total } = rollup(
      store,
      { level: "project", id: projectId },
      { kind: "memory" },
      { offset: ids.length, limit: PAGE },
    );
    ids.push(...items.map((k) => k.id));
    if (items.length === 0 || ids.length >= total) break;
  }
  const found: Record<KbPairKind, number> = { duplicate: 0, conflict: 0 };
  const seen = new Set<string>();
  const lines: string[] = [];
  let fresh = 0;
  for (const id of ids) {
    const memory = entry(store, id);
    for (const { candidate, verdict, score } of check(store, memory.owner, memory, id)) {
      const kind = pairKindOf(verdict);
      const pair = [Math.min(id, candidate.id), Math.max(id, candidate.id), kind].join();
      if (!kind || seen.has(pair)) continue;
      seen.add(pair);
      const known = pairsOf(store, id).some((p) => (p.a === candidate.id || p.b === candidate.id) && p.kind === kind);
      if (recordPair(store, id, candidate.id, kind, score, session.author) !== "open") continue;
      if (!known) fresh++;
      found[kind]++;
      const what = kind === "conflict" ? "conflict" : "dup";
      lines.push(`${shortId("kb", id)} ~ ${shortId("kb", candidate.id)} ${what} ${score.toFixed(2)}`);
    }
  }
  const head = `Checked ${plural(ids.length, "memory", "memories")} in ${shortId("project", projectId)}: ${found.duplicate} duplicate and ${found.conflict} conflict pairs open (${fresh} new). They show as ?dup and ?conflict in kb.`;
  const shown = fitting(lines, BUDGET.find - 200);
  const more = shown < lines.length ? [`+${lines.length - shown} more`] : [];
  return finish([head, ...lines.slice(0, shown), ...more].join("\n"), BUDGET.find);
}

export function kbQuality(agent: Agent, projectText: string | undefined, wantedDays: number): string {
  const projectId = projectArg(agent, projectText);
  const days = Math.min(3_650, Math.max(1, wantedDays));
  const r = qualityReport(agent.store, projectId, Date.now() - days * MS_PER_DAY);
  const share = (a: number, b: number) => (b === 0 ? "n/a" : `${Math.round((a * 100) / b)}%`);
  const per100 = r.claudeWrites === 0 ? "n/a" : ((r.humanCorrections * 100) / r.claudeWrites).toFixed(1);
  const { old, topic_closed, conflict, duplicate, folder_removed } = r.flags;
  const lines = [
    `Memory quality for ${shortId("project", projectId)}, last ${days} days (this machine's log).`,
    `1 Freshness: ${share(r.unflagged, r.liveMemories)} of ${r.liveMemories} live memories unflagged; old ${old}, topic closed ${topic_closed}, conflict ${conflict}, dup ${duplicate}, folder removed ${folder_removed}.`,
    `2 Human corrections: ${per100} per 100 Claude Code memory writes (${r.humanCorrections} corrections, ${r.claudeWrites} writes).`,
    `3 Missed duplicates: ${r.missed} of the human's ${r.humanMerges} merges and supersedes were never flagged (${share(r.missed, r.humanMerges)}).`,
    `4 Warning noise: ${r.keptBoth} of ${r.warnings} duplicate and conflict warnings kept both (${share(r.keptBoth, r.warnings)}).`,
    `5 Verification: ${r.verifies} verifies over ${r.sessions} sessions; ${r.flaggedActed} of ${r.flaggedReads} flagged reads then verified, fixed or retired (${share(r.flaggedActed, r.flaggedReads)}).`,
    `6 Concurrency: ${r.staleRefused} stale-rev refusals (${r.staleRecovered} followed by a write), ${r.autoMerged} automatic merges.`,
  ];
  return finish(lines.join("\n"), BUDGET.find);
}
