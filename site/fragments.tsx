/**
 * Pieces of the app for the first page: its own components, drawn once when the site is built, on the mission of the
 * films. Nothing here looks like Acta by imitation, so a change of its design changes the site too. What moves is in
 * `home.css`, by the `data-step` of each piece.
 */
import {
  BookOpen,
  Bot,
  Check,
  CircleHelp,
  Copy,
  Download,
  Folder,
  FolderGit2,
  FolderPlus,
  GitCommitHorizontal,
  Globe,
  HardDrive,
  Inbox,
  KeyRound,
  Library,
  LockKeyhole,
  type LucideIcon,
  Mic,
  Monitor,
  Moon,
  NotebookPen,
  Plug,
  SquareTerminal,
  Sun,
  UserRound,
  X,
} from "lucide-react";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  Badge,
  type Due,
  DueText,
  Item,
  type Priority,
  PriorityBadge,
  Region,
  type Status,
  StatusGlyph,
  Timeline,
} from "../src/renderer/design/index.ts";
import { StringsProvider } from "../src/renderer/design/strings.tsx";
import { DOC_CSS } from "../src/shared/client-doc-html.ts";
import en from "../src/shared/i18n/en.json";
import fr from "../src/shared/i18n/fr.json";

export { DOC_CSS };

type Language = "en" | "fr";
type Say = (english: string, french: string) => string;
type Text = (key: string, values?: Record<string, string | number>) => string;
const nothing = () => {};

function texts(language: Language): Text {
  const all: Record<string, unknown> = language === "fr" ? fr : en;
  return (key, values = {}) => {
    const found = all[key];
    const text =
      typeof found === "string" ? found : (found as Record<string, string>)?.[Number(values.n) === 1 ? "one" : "other"];
    if (!text) throw new Error(`no text ${key}`);
    return text
      .replace(/\{[Aa]gent\}/g, "Claude Code")
      .replace(/\{(\w+)\}/g, (whole, name: string) => String(values[name] ?? whole));
  };
}

/** What comes on stage at a step, and stays. */
const Step = ({ n, children }: { n: number; children: ReactNode }) => <div data-step={n}>{children}</div>;

function Week({ L, t }: { L: Say; t: Text }) {
  const row = (
    status: Status | "question",
    text: string,
    detail: string,
    due: Due,
    more: { priority?: Priority; person?: string } = {},
  ) => (
    <Item
      icon={status === "question" ? CircleHelp : undefined}
      lead={status === "question" ? undefined : <StatusGlyph status={status} />}
      text={text}
      detail={more.person ? `${detail} · ${t("question.asked", { name: more.person })}` : detail}
      end={
        <>
          {more.priority && <PriorityBadge priority={more.priority} label={t(`priority.${more.priority}`)} />}
          <DueText due={due} />
        </>
      }
      onOpen={nothing}
    />
  );
  const late: Due = { text: t("due.overdue", { n: 1 }), state: "late" };
  const inDays = (n: number): Due => ({
    text: n === 1 ? t("due.tomorrow") : t("due.in_days", { n }),
    state: "later",
  });
  const [platform, partners] = [L("Orders platform", "Plateforme commandes"), L("Partner API", "API partenaires")];
  return (
    <>
      <Region title={t("week.late")} count={2}>
        <div className="a-items">
          {row("active", L("Cut the NAT gateway bill", "Réduire la facture NAT"), platform, late)}
          {row("question", L("Who is on call in January?", "Qui est d’astreinte en janvier ?"), platform, late, {
            person: "Tomas Berg",
          })}
        </div>
      </Region>
      <Region title={t("week.soon")} count={3}>
        <div className="a-items">
          {row(
            "question",
            L("When may we drop the old key?", "Quand peut-on retirer l’ancienne clé ?"),
            partners,
            inDays(1),
            { person: "Karim Haddad" },
          )}
          {row("active", L("Rotate the signing keys", "Renouveler les clés de signature"), partners, inDays(2), {
            priority: "critical",
          })}
          {row("active", L("502 errors at each deploy", "Erreurs 502 à chaque déploiement"), platform, inDays(4), {
            priority: "high",
          })}
        </div>
      </Region>
    </>
  );
}

/** A session at the left, the page of its topic at the right, on one clock. */
function Session({ L, t }: { L: Say; t: Text }) {
  const claude = { kind: "agent", name: "Claude Code" } as const;
  const you = { kind: "human", name: L("You", "Vous") } as const;
  const line = (n: number, text: string, kind?: "quiet" | "typed") => (
    <Step n={n}>
      <p data-kind={kind}>{text}</p>
    </Step>
  );
  const today = (
    <Timeline
      onMenu={nothing}
      days={[
        {
          label: L("Today", "Aujourd’hui"),
          entries: [
            {
              id: "3",
              kind: "progress",
              author: claude,
              time: "09:14",
              fullTime: "09:14",
              body: (
                <p>
                  {L(
                    "Requests finish before a server stops. 20 deploys on staging, none lost.",
                    "Les requêtes se terminent avant l’arrêt d’un serveur. 20 déploiements de test, aucune perte.",
                  )}
                </p>
              ),
            },
          ],
        },
      ]}
    />
  );
  const thursday = (
    <Timeline
      onMenu={nothing}
      days={[
        {
          label: L("Thursday", "Jeudi"),
          entries: [
            {
              id: "2",
              kind: "decision",
              author: you,
              time: "16:44",
              fullTime: "16:44",
              body: (
                <p>
                  {L(
                    "The server waits for the database before it answers.",
                    "Le serveur attend la base de données avant de répondre.",
                  )}
                </p>
              ),
            },
          ],
        },
      ]}
    />
  );
  return (
    <>
      <div className="term">
        {line(
          0,
          L("Acta passes on: state, decisions, 1 question", "Acta transmet : l’état, les décisions, 1 question"),
          "quiet",
        )}
        {line(1, L("> Go on with the next step", "> Continue avec la prochaine étape"), "typed")}
        {line(2, L("Next step: let requests finish", "Prochaine étape : laisser finir les requêtes"))}
        {line(3, L("Editing src/ready.ts", "Modification de src/ready.ts"))}
        {line(4, L("20 deploys on staging, no request lost", "20 déploiements de test, aucune requête perdue"))}
        {line(5, L("Written down in Acta", "Noté dans Acta"))}
        <p className="prompt" aria-hidden>
          &gt; <i />
        </p>
      </div>
      <div className="topic">
        <h3 className="a-title">{L("502 errors at each deploy", "Erreurs 502 à chaque déploiement")}</h3>
        <p className="facts">
          <Badge tone="accent">{t("status.active")}</Badge>
          <PriorityBadge priority="high" label={t("priority.high")} />
          <span>{t("due.in_days", { n: 4 })}</span>
          <span className="who">
            <UserRound size={14} strokeWidth={1.5} /> Marie Laurent
          </span>
        </p>
        <Region title={t("section.state")}>
          <div className="a-prose swap" data-role="lead">
            <p data-leaves>
              {L(
                "Fixed on staging. Next: let requests finish before a server stops.",
                "Corrigé en préproduction. Ensuite : laisser finir les requêtes avant d’arrêter un serveur.",
              )}
            </p>
            <p data-step={6}>
              {L(
                "Ready for production. Waits for the evening Marie chooses.",
                "Prêt pour la production. Attend le soir choisi par Marie.",
              )}
            </p>
          </div>
        </Region>
        <Region title={t("section.timeline")}>
          {/* The first one is not seen: it keeps the room of all the entries, so that nothing under moves when one comes. */}
          <div className="kept">
            <div>
              {today}
              {thursday}
            </div>
            <div>
              <div data-step={6} data-grows>
                {today}
              </div>
              {thursday}
            </div>
          </div>
        </Region>
      </div>
    </>
  );
}

function Report({ L, t }: { L: Say; t: Text }) {
  const rows: [string, Status, string][] = [
    [L("502 errors at each deploy", "Erreurs 502 à chaque déploiement"), "active", L("Dec 31, 2026", "31 déc. 2026")],
    [L("CI without AWS keys", "CI sans clé AWS"), "done", ""],
    [L("Cut the NAT gateway bill", "Réduire la facture NAT"), "active", L("Dec 26, 2026", "26 déc. 2026")],
  ];
  return (
    <div className="paper">
      <div className="doc">
        <p className="doc-title">{L("Orders platform", "Plateforme commandes")}</p>
        <p className="quiet">{L("Week of Dec 21, 2026", "Semaine du 21 déc. 2026")}</p>
        <p className="quiet">Alexandre, {L("Cloud consultant", "Consultant cloud")}</p>
        <h2>{L("Topics of the week", "Sujets de la semaine")}</h2>
        <table>
          <thead>
            <tr>
              <th>{L("Topic", "Sujet")}</th>
              <th>{t("prop.status")}</th>
              <th>{t("prop.due")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([title, status, due]) => (
              <tr key={title}>
                <td>
                  <strong>{title}</strong>
                </td>
                <td>{t(`status.${status}`)}</td>
                <td>{due}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

const Glyph = ({ of: Shape }: { of: LucideIcon }) => <Shape size={16} strokeWidth={1.75} />;

/** The same request in two new sessions: what the agent asks, or what it already knows. */
const Without = ({ L }: { L: Say }) => (
  <div className="pane asks">
    <p>{L("> Go on with the 502 errors", "> Continue sur les erreurs 502")}</p>
    <p data-step="1">{L("Which 502 errors? Where do you see them?", "Quelles erreurs 502 ? Où les voyez-vous ?")}</p>
    <p data-step="2">{L("What have you tried so far?", "Qu’avez-vous déjà essayé ?")}</p>
    <p data-step="3">{L("Was anything decided?", "Quelque chose a-t-il été décidé ?")}</p>
  </div>
);
const With = ({ L }: { L: Say }) => (
  <div className="pane asks">
    <p>{L("> Go on with the 502 errors", "> Continue sur les erreurs 502")}</p>
    <p data-step="4">
      <mark>{L("Where it stands:", "Où on en est :")}</mark>{" "}
      {L("fixed on staging, not in production.", "corrigé en préproduction, pas en production.")}
    </p>
    <p data-step="5">
      <mark>{L("Decided on Thursday:", "Décidé jeudi :")}</mark>{" "}
      {L("the server waits for the database.", "le serveur attend la base de données.")}
    </p>
    <p data-step="6">
      <mark>{L("Next:", "Ensuite :")}</mark>{" "}
      {L(
        "let requests finish before a server stops. I am on it.",
        "laisser finir les requêtes avant d’arrêter un serveur. Je m’en occupe.",
      )}
    </p>
  </div>
);

/** Each picture shows one thing, and none is laid out as another: this is how they are told apart at a glance. */
function Folders({ L, t }: { L: Say; t: Text }) {
  const row = (glyph: ReactNode, name: string, deep = false, end?: ReactNode) => (
    <p data-deep={deep || undefined}>
      {glyph}
      <span>{name}</span>
      {end}
    </p>
  );
  return (
    <>
      <p className="path">
        <Glyph of={Folder} /> ~/missions/<b>orders-platform</b>
      </p>
      <div className="pane tree">
        <p>
          <strong>{L("Orders platform", "Plateforme commandes")}</strong>
        </p>
        {row(<Glyph of={Inbox} />, t("tree.inbox"), true, <i>2</i>)}
        {row(<StatusGlyph status="active" />, L("502 errors at each deploy", "Erreurs 502 à chaque déploiement"), true)}
        {row(<StatusGlyph status="blocked" />, L("Fewer alerts at night", "Moins d’alertes la nuit"), true)}
        {row(<StatusGlyph status="done" />, L("CI without AWS keys", "CI sans clé AWS"), true)}
      </div>
    </>
  );
}

const Agents = () => (
  <>
    <span className="logo" />
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      {[14, 50, 86].map((y) => (
        <path key={y} d={`M0 50 C50 50 50 ${y} 100 ${y}`} vectorEffect="non-scaling-stroke" />
      ))}
    </svg>
    <div className="names">
      {["Claude Code", "Codex", "Gemini"].map((name) => (
        <p key={name} className="pane">
          {name}
        </p>
      ))}
    </div>
  </>
);

const Written = ({ L }: { L: Say }) => (
  <>
    <div className="pane shell">
      <p>{L("> Go on with the next step", "> Continue avec la prochaine étape")}</p>
      <p>{L("Editing src/ready.ts", "Modification de src/ready.ts")}</p>
      <p>{L("20 deploys, no request lost", "20 déploiements, aucune perte")}</p>
    </div>
    <div className="pane noted">
      <p>
        <Glyph of={Check} /> {L("Written down in Acta", "Noté dans Acta")}
      </p>
      <p>{L("Ready for production.", "Prêt pour la production.")}</p>
    </div>
  </>
);

function Meeting({ L, t }: { L: Say; t: Text }) {
  const said = (time: string, who: string, words: ReactNode) => (
    <p>
      <time>{time}</time>
      <span>
        <b>{who}</b> {words}
      </span>
    </p>
  );
  return (
    <>
      <div className="said">
        {said(
          "10:02",
          "Karim",
          L("Two partners still use the old key.", "Deux partenaires utilisent encore l’ancienne clé."),
        )}
        {said("10:04", "Marie", <mark>{L("We stop it on January 15.", "On l’arrête le 15 janvier.")}</mark>)}
        {said("10:05", "Karim", <mark>{L("Who warns them?", "Qui les prévient ?")}</mark>)}
      </div>
      <div className="made">
        <div className="pane">
          <Badge tone="accent">{t("entry.decision")}</Badge>
          <p>{L("The old key stops on January 15", "L’ancienne clé s’arrête le 15 janvier")}</p>
        </div>
        <div className="pane">
          <Badge tone="warning">{L("Question", "Question")}</Badge>
          <p>{L("Who warns the partners?", "Qui prévient les partenaires ?")}</p>
        </div>
      </div>
    </>
  );
}

function Changes({ L }: { L: Say }) {
  const line = (n: number, code: string, kind?: "less" | "more") => (
    <p data-line={kind}>
      <i>{n}</i>
      {kind === "less" ? "- " : kind === "more" ? "+ " : "  "}
      {code}
    </p>
  );
  return (
    <div className="pane diff">
      <header>
        <Glyph of={GitCommitHorizontal} />
        <strong>{L("Let requests finish", "Laisser finir les requêtes")}</strong>
        <code>8c41f0e</code>
      </header>
      {line(12, 'process.on("SIGTERM", () => {')}
      {line(13, "  process.exit(0);", "less")}
      {line(13, "  ready = false;", "more")}
      {line(14, "  server.close(() => process.exit(0));", "more")}
      {line(15, "});")}
      {line(16, "")}
      {line(17, "server.listen(PORT);")}
    </div>
  );
}

const Capture = ({ L }: { L: Say }) => (
  <div className="pane note">
    <p className="typed">
      {L("Call Marie back", "Relancer Marie")}
      <i className="caret" />
    </p>
    <footer>
      <kbd>Ctrl</kbd>
      <kbd>N</kbd>
    </footer>
  </div>
);

const Rules = ({ L }: { L: Say }) => (
  <div className="pane sheet">
    <strong>{L("Deploying", "Déployer")}</strong>
    <ul>
      <li>{L("Never on a Friday", "Jamais le vendredi")}</li>
      <li>
        {L("Always through ", "Toujours par ")}
        <code>terraform</code>
      </li>
      <li>{L("Two regions at least", "Deux régions minimum")}</li>
    </ul>
  </div>
);

const Asked = ({ L, t }: { L: Say; t: Text }) => (
  <>
    <div className="pane ask">
      <p>{L("Which evening may we deploy?", "Quel soir peut-on déployer ?")}</p>
    </div>
    <p className="asked">
      <span>ML</span>
      <b>Marie Laurent</b>
      <DueText due={{ text: t("due.tomorrow"), state: "later" }} />
    </p>
  </>
);

const Secrets = ({ L }: { L: Say }) => (
  <div className="pane secret">
    <p>
      <Glyph of={KeyRound} />
      <strong>PostgreSQL</strong>
    </p>
    <dl>
      <dt>{L("User", "Utilisateur")}</dt>
      <dd>orders_app</dd>
      <dt>{L("Password", "Mot de passe")}</dt>
      <dd>••••••••••</dd>
    </dl>
  </div>
);

/** Where everything is, and what leaves of it: what an agent reads. */
function Where({ L }: { L: Say }) {
  const place = (icon: LucideIcon, name: string, about: string) => (
    <div className="place">
      <Glyph of={icon} />
      <strong>{name}</strong>
      <span>{about}</span>
    </div>
  );
  return (
    <>
      <div className="inside">
        <p>
          <Glyph of={Monitor} /> {L("Your computer", "Votre ordinateur")}
        </p>
        {place(LockKeyhole, "Acta", L("Encrypted database", "Base de données chiffrée"))}
        <span className="link" />
        {place(Bot, L("Your agent", "Votre agent"), "Claude Code, Codex, Gemini")}
      </div>
      <span className="link" data-out>
        <span>{L("what it reads", "ce qu’il lit")}</span>
      </span>
      {place(Globe, L("Its provider", "Son fournisseur"), "Anthropic, OpenAI, Google")}
    </>
  );
}

const ALL = {
  ...{ week: Week, session: Session, report: Report },
  // Without and with
  ...{ without: Without, with: With },
  // How it works
  ...{ folder: Folders, plug: Agents, agent: Written },
  // Also in Acta, by chapter
  ...{ "transcripts-and-voice": Meeting, "files-and-commits": Changes },
  ...{ notes: Capture, knowledge: Rules, people: Asked, vault: Secrets },
  where: Where,
};

/** Each piece as HTML. It is a picture: out of the way of the keyboard and of screen readers, the text beside it says it. */
export function fragments(language: Language): Record<string, string> {
  const L: Say = (english, french) => (language === "fr" ? french : english);
  const t = texts(language);
  return Object.fromEntries(
    Object.entries(ALL).map(([name, Piece]) => [
      name,
      `<div class="app" data-piece="${name}"${["without", "with", "session"].includes(name) ? " data-clock" : ""} aria-hidden="true" inert>${renderToStaticMarkup(
        <StringsProvider value={t}>
          <Piece L={L} t={t} />
        </StringsProvider>,
      )}</div>`,
    ]),
  );
}

const GLYPHS = {
  ...{
    moon: Moon,
    sun: Sun,
    world: Globe,
    check: Check,
    copy: Copy,
    close: X,
    install: Download,
    guide: BookOpen,
    terminal: SquareTerminal,
  },
  // How it works
  ...{ folder: FolderPlus, plug: Plug, agent: Bot },
  // Also in Acta, by chapter
  ...{ notes: NotebookPen, knowledge: Library, people: CircleHelp, vault: KeyRound },
  ...{ "transcripts-and-voice": Mic, "files-and-commits": FolderGit2 },
  // Security
  ...{ computer: HardDrive, lock: LockKeyhole, out: Globe },
} satisfies Record<string, LucideIcon>;

/** An icon of the app, for the pages around. */
export const icon = (name: keyof typeof GLYPHS, size = 16): string => {
  const Shape = GLYPHS[name];
  return renderToStaticMarkup(<Shape size={size} strokeWidth={1.75} aria-hidden />);
};
