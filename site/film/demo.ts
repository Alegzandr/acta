/**
 * The made-up work the videos show, in both languages, and the stand-in for Claude Code.
 *
 * `seed <store> <language> <folder>` fills an empty store. `claude <store> <steps.json>` plays a session: its lines
 * in the terminal come from the scene, but what it writes to Acta goes through the core, as the real one's does.
 */
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { type Key, KeyFile } from "../../src/core/keys.ts";
import type { Author, Owner, Priority, RecordRef, Status } from "../../src/core/model.ts";
import { Presence } from "../../src/core/presence.ts";
import { addFolder } from "../../src/core/store/folders.ts";
import * as kb from "../../src/core/store/kb.ts";
import { addMessage, type MessageText } from "../../src/core/store/messages.ts";
import { addNote, type NoteTopic, noteToEntry, noteToTopic } from "../../src/core/store/notes.ts";
import * as people from "../../src/core/store/people.ts";
import { ask, type NewQuestion } from "../../src/core/store/questions.ts";
import * as records from "../../src/core/store/records.ts";
import { Store } from "../../src/core/store/store.ts";
import { log, type NewEntry } from "../../src/core/store/timeline.ts";
import { markProcessed } from "../../src/core/store/transcripts.ts";
import type { SessionState } from "../../src/shared/sessions.ts";

type Language = "en" | "fr";
const DAY = 86_400_000;
const HOUR = 3_600_000;
const openStore = (dir: string) => Store.open({ dir, keys: [new KeyFile(dir)] });

/** A day from today, as Acta writes it. */
const inDays = (n: number) => {
  const day = new Date(Date.now() + n * DAY);
  return [day.getFullYear(), day.getMonth() + 1, day.getDate()].map((part) => String(part).padStart(2, "0")).join("-");
};

export function seed(dir: string, language: Language, folder: string): void {
  const L = (en: string, fr: string) => (language === "fr" ? fr : en);
  const store = openStore(dir);
  store.write(() => {
    people.setProfile(store, { name: "Alexandre", jobTitle: L("Cloud consultant", "Consultant cloud") });
    const project = (title: string, description = "") => records.createProject(store, { title, description }, "human");
    const platform = project(
      L("Orders platform", "Plateforme commandes"),
      L("Takes the orders of the shops, in two regions.", "Reçoit les commandes des boutiques, dans deux régions."),
    );
    const partners = project(L("Partner API", "API partenaires"));
    const move = project(L("Move to AWS", "Migration vers AWS"));
    addFolder(store, { owner: { level: "project", id: platform }, path: folder }, "human");

    const person = (name: string, jobTitle: string, addressNote: string, email?: string) => {
      const id = people.createContact(store, { name, level: { projectId: null, epicId: null } }, "human");
      people.updateContact(store, id, { jobTitle, addressNote, email, company: "Verdier" }, "human");
      return id;
    };
    const marie = person(
      "Marie Laurent",
      L("Tech lead", "Tech lead"),
      L("First name, short messages.", "Tutoiement, messages courts."),
      "marie.laurent@example.com",
    );
    const tomas = person("Tomas Berg", "SRE", L("First name.", "Tutoiement."));
    const karim = person("Karim Haddad", L("Security", "Sécurité"), L("Formal.", "Vouvoiement."));

    const epic = (title: string) => records.createEpic(store, { projectId: platform, title }, "human");
    const topic = (
      at: { projectId: number; epicId?: number },
      title: string,
      status: Status,
      { due, ...more }: { due?: number; priority?: Priority; description?: string } = {},
    ) => {
      const id = records.createTopic(store, { ...at, title, status, ...more }, "human");
      if (due !== undefined) records.setDue(store, { record: { level: "topic", id }, dueOn: inDays(due) }, "human");
      return id;
    };
    /** `ago` in hours. The store writes the present: the row is dated afterwards. */
    const entry = (topicId: number, by: Author, kind: NewEntry["kind"], ago: number, text: string, state?: string) => {
      const { id } = log(store, { topicId, kind, text, ...(state && { state }) }, by);
      const at = Date.now() - ago * HOUR;
      store.run("UPDATE entries SET created_at = ?, updated_at = ? WHERE id = ?", at, at, id);
      if (state) store.run("UPDATE topics SET state_updated_at = ? WHERE id = ?", at, topicId);
    };
    const asked = (topicId: number, text: string, askedTo: number, due: number) =>
      ask(store, { owner: { level: "topic", id: topicId }, text, askedTo, expectedOn: inDays(due) }, "claude");

    const deploys = { projectId: platform, epicId: epic(L("Deployments", "Déploiements")) };
    const costs = { projectId: platform, epicId: epic(L("Costs and alerts", "Coûts et alertes")) };

    const errors = topic(deploys, L("502 errors at each deploy", "Erreurs 502 à chaque déploiement"), "active", {
      due: 4,
      priority: "high",
      description: L(
        "Since the move to two regions, the orders API loses requests for a minute at each deploy: new pods get traffic before their connections to the database are open.",
        "Depuis le passage à deux régions, l’API perd des requêtes pendant une minute à chaque déploiement : les nouveaux pods reçoivent du trafic avant d’avoir ouvert leurs connexions à la base.",
      ),
    });
    entry(
      errors,
      "claude",
      "progress",
      74,
      L(
        "Reproduced on staging: 502 for 40 seconds, while the new pods open their connections.",
        "Reproduit en préproduction : des 502 pendant 40 secondes, le temps que les nouveaux pods ouvrent leurs connexions.",
      ),
    );
    entry(
      errors,
      "human",
      "discussion",
      52,
      L(
        "Marie: the partners see these errors. No deploy in the afternoon until it is fixed.",
        "Marie : les partenaires voient ces erreurs. Pas de déploiement l’après-midi tant que ce n’est pas réglé.",
      ),
    );
    entry(
      errors,
      "human",
      "decision",
      50,
      L(
        "A readiness probe of its own, `/ready`, waits for the database. `/health` is for restarts only.",
        "Une sonde à part, `/ready`, attend la base de données. `/health` ne sert qu’aux redémarrages.",
      ),
    );
    entry(
      errors,
      "claude",
      "progress",
      25,
      L(
        "The probe is in `src/ready.ts`. No request lost on 20 deploys in staging.",
        "La sonde est dans `src/ready.ts`. Aucune requête perdue sur 20 déploiements en préproduction.",
      ),
      L(
        "Fixed on staging. Next: let the old pods finish their requests before they stop.",
        "Corrigé en préproduction. Ensuite : laisser les anciens pods finir leurs requêtes avant de s’arrêter.",
      ),
    );
    people.setReportTo(store, { record: { kind: "topic", id: errors }, contactId: marie }, "human");
    asked(
      errors,
      L("Which evening can we deploy to production?", "Quel soir peut-on déployer en production ?"),
      marie,
      1,
    );

    topic(deploys, L("Roll back in one command", "Revenir en arrière d’une commande"), "planned", {
      due: 9,
      priority: "medium",
    });
    topic(deploys, L("Canary releases", "Déploiements canari"), "draft");
    const oidc = topic(deploys, L("CI without AWS keys", "CI sans clé AWS"), "active");
    entry(
      oidc,
      "claude",
      "progress",
      30,
      L(
        "The pipeline signs in with OIDC. The two old AWS keys are deleted.",
        "La CI se connecte par OIDC. Les deux anciennes clés AWS sont supprimées.",
      ),
    );
    records.updateTopic(store, oidc, { status: "done" }, "claude");

    const nat = topic(costs, L("Cut the NAT gateway bill", "Réduire la facture NAT"), "active", { due: -1 });
    entry(
      nat,
      "claude",
      "progress",
      27,
      L(
        "70% of the traffic of the NAT gateway goes to S3. An endpoint in `infra/network.tf` avoids it.",
        "70 % du trafic de la passerelle NAT va vers S3. Un point d’accès dans `infra/network.tf` l’évite.",
      ),
      L("Applied in Paris. Left: the second region.", "Appliqué à Paris. Reste : la deuxième région."),
    );
    const alerts = topic(costs, L("Fewer alerts at night", "Moins d’alertes la nuit"), "active", { priority: "low" });
    entry(
      alerts,
      "claude",
      "progress",
      80,
      L(
        "31 of the 40 alerts of last month needed nobody. The new thresholds are ready.",
        "31 des 40 alertes du mois dernier ne demandaient personne. Les nouveaux seuils sont prêts.",
      ),
      L(
        "Blocked until Tomas gives the on-call schedule.",
        "Bloqué tant que Tomas n’a pas donné le planning d’astreinte.",
      ),
    );
    records.updateTopic(store, alerts, { status: "blocked" }, "claude");
    asked(alerts, L("Who is on call in January?", "Qui est d’astreinte en janvier ?"), tomas, -1);
    topic({ projectId: platform }, L("Upgrade to PostgreSQL 18", "Passer à PostgreSQL 18"), "planned", { due: 6 });

    const keys = topic(
      { projectId: partners },
      L("Rotate the signing keys", "Renouveler les clés de signature"),
      "active",
      { due: 2, priority: "critical" },
    );
    entry(
      keys,
      "claude",
      "progress",
      6,
      L(
        "Both keys are accepted. Three partners still check with the old one.",
        "Les deux clés sont acceptées. Trois partenaires vérifient encore avec l’ancienne.",
      ),
      L("Waits for Karim’s go-ahead to drop the old key.", "Attend l’accord de Karim pour retirer l’ancienne clé."),
    );
    asked(keys, L("When may we drop the old key?", "Quand peut-on retirer l’ancienne clé ?"), karim, 1);
    topic(
      { projectId: partners },
      L("A rate limit for each partner", "Une limite d’appels par partenaire"),
      "planned",
      { due: 5 },
    );
    topic({ projectId: move }, L("Copy the invoices to S3", "Copier les factures vers S3"), "planned", { due: 3 });

    const know = (
      owner: Owner,
      kind: "memory" | "document",
      by: Author,
      days: number,
      title: string,
      summary: string,
      body: string,
    ) => {
      const id = kb.create(store, { owner, kind, title, summary, body }, by);
      const at = Date.now() - days * DAY;
      store.run("UPDATE kb_entries SET created_at = ?, updated_at = ?, verified_at = ? WHERE id = ?", at, at, at, id);
    };
    const onPlatform: Owner = { level: "project", id: platform };
    know(
      { level: "topic", id: errors },
      "memory",
      "claude",
      2,
      L("Staging has one pod, not three", "Un seul pod en préproduction, pas trois"),
      L(
        "A deploy that passes there can fail in production: test with `replicas: 3`.",
        "Un déploiement qui y passe peut échouer en production : tester avec `replicas: 3`.",
      ),
      L(
        "The errors only show when several pods start together.",
        "Les erreurs ne se voient que si plusieurs pods démarrent ensemble.",
      ),
    );
    know(
      onPlatform,
      "memory",
      "claude",
      104,
      L("Staging sleeps at night", "La préproduction dort la nuit"),
      L(
        "The first request of the morning takes 40 seconds: it is not a bug.",
        "La première requête du matin prend 40 secondes : ce n’est pas un bug.",
      ),
      L(
        "It goes down to zero pods from 8 pm to 7 am, to save money.",
        "Elle descend à zéro pod de 20 h à 7 h, pour économiser.",
      ),
    );
    know(
      onPlatform,
      "memory",
      "human",
      12,
      L("Never run terraform apply by hand", "Jamais de terraform apply à la main"),
      L(
        "Everything goes through the pipeline, with a plan that someone read.",
        "Tout passe par la CI, avec un plan relu par quelqu’un.",
      ),
      L(
        "The state was locked for a whole day in October.",
        "En octobre, l’état est resté verrouillé une journée entière.",
      ),
    );
    know(
      onPlatform,
      "document",
      "claude",
      20,
      L("The path of a request", "Le trajet d’une requête"),
      L(
        "From the load balancer to the database. Read before touching the network.",
        "Du répartiteur de charge à la base. À lire avant de toucher au réseau.",
      ),
      L(
        "## Entry\n\nThe load balancer picks the nearest region.\n\n## API\n\n1. A pod checks the partner’s signature.\n2. It writes the order in PostgreSQL.\n3. It puts a message in the queue.\n\n## Failover\n\nIf a region stops, the other takes all the traffic in 30 seconds.",
        "## Entrée\n\nLe répartiteur choisit la région la plus proche.\n\n## API\n\n1. Un pod vérifie la signature du partenaire.\n2. Il écrit la commande dans PostgreSQL.\n3. Il dépose un message dans la file.\n\n## Bascule\n\nSi une région s’arrête, l’autre prend tout le trafic en 30 secondes.",
      ),
    );

    for (const text of [
      L("The cost dashboard forgets the second region", "Le tableau des coûts oublie la deuxième région"),
      L("Marie: production is fine on Tuesday after 8 pm", "Marie : la production, c’est bon mardi après 20 h"),
    ])
      addNote(store, { projectId: platform, text }, "human");

    // The work is some days old, and the clock of the seed is not news.
    const before = Date.now() - 5 * DAY;
    const old = Date.now() - 12 * DAY;
    store.run("UPDATE entries SET created_at = ?, updated_at = ? WHERE kind = 'system'", before, before);
    for (const table of ["projects", "epics", "topics", "questions"])
      store.run(`UPDATE ${table} SET created_at = ?, updated_at = ?`, old, before);
    store.run(
      "UPDATE topics SET updated_at = coalesce((SELECT max(created_at) FROM entries WHERE topic_id = topics.id), updated_at)",
    );
    store.run("UPDATE notes SET created_at = ?, updated_at = ?", Date.now() - HOUR, Date.now() - HOUR);
  });
  store.close();
}

/** What a scene has the stand-in do, by the ids of the seed. `kept`: what it writes counts as coming out of the transcript. */
const ACTS = {
  log: (s: Store, a: NewEntry) => ({ kind: "entry" as const, id: log(s, a, "claude").id }),
  memory: (s: Store, a: Omit<kb.NewKb, "kind">) => ({
    kind: "kb" as const,
    id: kb.create(s, { ...a, kind: "memory" }, "claude"),
  }),
  topic: (s: Store, a: Parameters<typeof records.createTopic>[1]) => ({
    kind: "topic" as const,
    id: records.createTopic(s, a, "claude"),
  }),
  ask: (s: Store, a: NewQuestion & { inDays: number }) => ({
    kind: "question" as const,
    id: ask(s, { ...a, expectedOn: inDays(a.inDays) }, "claude"),
  }),
  message: (s: Store, a: MessageText & { owner: Owner }) => void addMessage(s, a, "claude"),
  noteTopic: (s: Store, a: NoteTopic) => void noteToTopic(s, a, "claude"),
  noteEntry: (s: Store, a: { id: number; topicId: number }) => void noteToEntry(s, a, "claude"),
  processed: (s: Store, id: number, outputs: RecordRef[]) => markProcessed(s, { id, outputs }, "claude"),
};
type Step = { print?: string; wait?: number; state?: SessionState; act?: keyof typeof ACTS; with?: unknown };

async function claude(dir: string, file: string): Promise<void> {
  const store = openStore(dir);
  const presence = new Presence(dir, new KeyFile(dir).load() as Key);
  const { ACTA_LAUNCH: launch = null, ACTA_TOPIC, ACTA_EPIC, ACTA_PROJECT = "P-1", ACTA_INSTANCE = "1" } = process.env;
  const id = randomUUID();
  const focus = ACTA_TOPIC ?? ACTA_EPIC ?? null;
  const session = { id, projectId: Number(ACTA_PROJECT.slice(2)), focus, worksOn: focus, launch };
  presence.register({ ...session, instance: Number(ACTA_INSTANCE) }, Date.now());
  setInterval(() => presence.heartbeat(id, Date.now()), 10_000);
  const outputs: RecordRef[] = [];
  for (const step of JSON.parse(fs.readFileSync(file, "utf8")) as Step[]) {
    if (step.state) presence.setState(id, step.state, null, Date.now());
    if (step.print !== undefined) process.stdout.write(`${step.print}\n`);
    if (step.act) {
      const made = (ACTS[step.act] as (s: Store, a: unknown, o: RecordRef[]) => RecordRef | undefined)(
        store,
        step.with,
        outputs,
      );
      if (made) outputs.push(made);
    }
    if (step.wait) await sleep(step.wait);
  }
  // Then it waits for the person, until its terminal closes.
  presence.setState(id, "idle", null, Date.now());
  process.stdin.resume();
}

const [, , action, dir = "", second = "", folder = ""] = process.argv;
if (action === "seed") seed(dir, second as Language, folder);
else if (action === "claude") void claude(dir, second);
