/**
 * Fills a database as years of use would: `npm run perf` measures the app on it.
 * Always the same content, so that two runs compare.
 */
import { KeyFile } from "../../src/core/keys.ts";
import { type Owner, STATUSES } from "../../src/core/model.ts";
import * as kb from "../../src/core/store/kb.ts";
import { addNote } from "../../src/core/store/notes.ts";
import { ask } from "../../src/core/store/questions.ts";
import * as records from "../../src/core/store/records.ts";
import { Store } from "../../src/core/store/store.ts";
import { log } from "../../src/core/store/timeline.ts";

export const SIZE = {
  projects: 20,
  epics: 10,
  topics: 25,
  entries: 10,
  long: 1_000,
  kb: 150,
  notes: 20,
  sections: 1_500,
};

const WORDS =
  "window terminal session folder commit branch review cache index query layout editor panel record version release update memory project timeline question answer decision draft".split(
    " ",
  );
let state = 42;
/** The same numbers at each run. */
function random(n: number): number {
  state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
  return Math.floor((state / 2_147_483_648) * n);
}
const words = (n: number) => Array.from({ length: n }, () => WORDS[random(WORDS.length)]).join(" ");
const markdown = () => `${words(12)}.\n\n- **${words(2)}** ${words(6)}\n- \`${words(1)}\` ${words(8)}\n\n${words(25)}.`;

export function seed(dir: string): void {
  const store = Store.open({ dir, keys: [new KeyFile(dir)] });
  const { projects, epics, topics, entries, long, kb: known, notes, sections } = SIZE;
  store.write(() => {
    for (let p = 0; p < projects; p++) {
      const projectId = records.createProject(store, { title: `Project ${p + 1} ${words(2)}` }, "human");
      const onProject: Owner = { level: "project", id: projectId };
      for (let e = 0; e < epics; e++) {
        const epicId = records.createEpic(store, { projectId, title: `${words(3)}` }, "human");
        for (let n = 0; n < topics; n++) {
          const status = STATUSES[random(STATUSES.length)];
          const title = `${words(5)}`;
          const id = records.createTopic(store, { projectId, epicId, title, description: markdown(), status }, "human");
          const first = p + e + n === 0;
          for (let i = 0; i < (first ? long : entries); i++) {
            const kind = i % 5 === 0 ? "decision" : "progress";
            log(
              store,
              { topicId: id, kind, text: markdown(), ...(i === 0 && { state: markdown() }) },
              i % 2 ? "claude" : "human",
            );
          }
          if (n % 5 === 0) ask(store, { owner: { level: "topic", id }, text: `${words(8)}?` }, "human");
        }
      }
      for (let n = 0; n < known; n++) {
        const kind = n % 3 === 0 ? "document" : "memory";
        const body =
          p + n === 0
            ? Array.from({ length: sections }, (_, i) => `## Section ${i + 1}\n\n${markdown()}`).join("\n\n")
            : markdown();
        kb.create(store, { owner: onProject, kind, title: `${words(4)} ${n}`, summary: words(10), body }, "human");
      }
      for (let n = 0; n < notes; n++) addNote(store, { projectId, text: markdown() }, "human");
    }
    // Over two years: what counts "the last 7 days" reads a week.
    const day = 86_400_000;
    store.run("UPDATE entries SET created_at = created_at - (id * 7919 % 730) * ?", day);
    store.run("UPDATE topics SET created_at = created_at - (id * 7919 % 730) * ?", day);
  });
  store.close();
}

/** What an agent does while the app is open: one commit from another process each time. */
export async function write(dir: string, times: number, everyMs: number): Promise<void> {
  const store = Store.open({ dir, keys: [new KeyFile(dir)] });
  for (let n = 0; n < times; n++) {
    log(store, { topicId: 2, kind: "progress", text: markdown() }, "claude");
    await new Promise((done) => setTimeout(done, everyMs));
  }
  store.close();
}

const [, , action, dir = "", times = "0", everyMs = "0"] = process.argv;
if (action === "seed") seed(dir);
else if (action === "write") void write(dir, Number(times), Number(everyMs));
