/**
 * Pieces of the app for the first page: its own components, drawn once when the site is built, on the mission of the
 * films. Nothing here looks like Acta by imitation, so a change of its design changes the site too. What moves is in
 * `home.css`, by the `data-step` of each piece.
 */
import {
  ArrowRight,
  CircleHelp,
  FileText,
  Inbox,
  Lock,
  Moon,
  Paperclip,
  Pin,
  Signpost,
  Sun,
  TriangleAlert,
  UserRound,
} from "lucide-react";
import { Fragment, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  Badge,
  Button,
  Checkbox,
  type Due,
  DueText,
  Item,
  type Priority,
  PriorityBadge,
  Region,
  type Status,
  StatusGlyph,
  Timeline,
  TranscriptRow,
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
  const [platform, partners, move] = [
    L("Orders platform", "Plateforme commandes"),
    L("Partner API", "API partenaires"),
    L("Move to AWS", "Migration vers AWS"),
  ];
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
      <Region title={t("week.soon")} count={5}>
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
          {row("planned", L("Copy the invoices to S3", "Copier les factures vers S3"), move, inDays(3))}
          {row("active", L("502 errors at each deploy", "Erreurs 502 à chaque déploiement"), platform, inDays(4), {
            priority: "high",
          })}
          {row("planned", L("A rate limit for each partner", "Une limite d’appels par partenaire"), partners, inDays(5))}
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
  return (
    <>
      <div className="term">
        {line(0, L("Acta: T-1, its state, 2 decisions, 1 question", "Acta : T-1, son état, ses décisions, 1 question"), "quiet")}
        {line(1, L("> Go on with the next step", "> Continue avec la prochaine étape"), "typed")}
        {line(2, L("Next step: let the old pods finish", "Prochaine étape : laisser finir les anciens pods"))}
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
                "Fixed on staging. Next: let the old pods finish their requests before they stop.",
                "Corrigé en préproduction. Ensuite : laisser les anciens pods finir leurs requêtes avant de s’arrêter.",
              )}
            </p>
            <p data-step={6}>
              {L("Ready for production. Waits for the evening Marie chooses.", "Prêt pour la production. Attend le soir choisi par Marie.")}
            </p>
          </div>
        </Region>
        <Region title={t("section.timeline")}>
          <div data-step={6} data-grows>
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
                            "Old pods finish their requests before they stop. 20 deploys on staging, none lost.",
                            "Les anciens pods finissent leurs requêtes avant de s’arrêter. 20 déploiements de test, aucune perte.",
                          )}
                        </p>
                      ),
                    },
                  ],
                },
              ]}
            />
          </div>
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
                        {L("A readiness probe of its own, ", "Une sonde à part, ")}
                        <code>/ready</code>
                        {L(", waits for the database.", ", attend la base de données.")}
                      </p>
                    ),
                  },
                ],
              },
            ]}
          />
        </Region>
      </div>
    </>
  );
}

function Note({ L, t }: { L: Say; t: Text }) {
  const went = (to: string) => `${t("inbox.filed_as")} ${to}`;
  return (
    <>
      <div className="a-composer">
        <p className="typed">
          <span>{L("Delete the preview environments after 7 days", "Supprimer les environnements de test après 7 jours")}</span>
        </p>
        <div className="a-composer-foot">
          <span className="a-button" data-variant="ghost" data-compact>
            <Paperclip size={16} strokeWidth={1.5} />
          </span>
          <Button variant="primary" compact>
            {t("inbox.add")}
          </Button>
        </div>
      </div>
      <Region title={t("tree.inbox")}>
        <div className="a-items">
          <div data-step={2} data-grows>
            <Item
              icon={Inbox}
              text={L("Delete the preview environments after 7 days", "Supprimer les environnements de test après 7 jours")}
              wrap
              detail={went(L("Short-lived preview environments", "Environnements de test éphémères"))}
              onOpen={nothing}
            />
          </div>
            <Item
              icon={Inbox}
              text={L("Marie: production is fine on Tuesday after 8 pm", "Marie : la production, c’est bon mardi après 20 h")}
              wrap
              detail={went(L("502 errors at each deploy", "Erreurs 502 à chaque déploiement"))}
              onOpen={nothing}
            />
            <Item
              icon={Inbox}
              text={L("The cost dashboard forgets the second region", "Le tableau des coûts oublie la deuxième région")}
              wrap
              detail={went(L("Costs and alerts", "Coûts et alertes"))}
              onOpen={nothing}
            />
        </div>
      </Region>
    </>
  );
}

function People({ L, t }: { L: Say; t: Text }) {
  return (
    <>
      <Region title={t("section.questions")} count={1}>
        <div className="a-items">
          <Item
            icon={CircleHelp}
            text={L("Which evening can we deploy to production?", "Quel soir peut-on déployer en production ?")}
            wrap
            detailWraps
            detail={
              <>
                {t("question.asked", { name: "Marie Laurent" })}{" "}
                <DueText due={{ text: t("due.overdue", { n: 1 }), state: "late" }} />
              </>
            }
            onOpen={nothing}
          />
        </div>
      </Region>
      <div className="mail a-prose">
        <p>{L("Hi Marie,", "Salut Marie,")}</p>
        <p>
          {L(
            "The 502 errors are fixed on staging: 20 deploys, no request lost. Which evening can I go to production? It takes ten minutes.",
            "Les erreurs 502 sont corrigées en préproduction : 20 déploiements, aucune requête perdue. Quel soir puis‑je passer en production ? Il faut dix minutes.",
          )}
        </p>
        <p>Alexandre</p>
        <div className="end">
          <Button variant="primary" compact>
            {L("Open in Outlook on the web", "Ouvrir dans Outlook sur le web")}
          </Button>
        </div>
      </div>
    </>
  );
}

function Knowledge({ L, t }: { L: Say; t: Text }) {
  return (
    <>
      <Region title={t("section.knowledge")} count={3}>
        <div className="a-items">
          <Item
            icon={Pin}
            text={L("Never run terraform apply by hand", "Jamais de terraform apply à la main")}
            selected
            detail={L("Everything goes through the pipeline.", "Tout passe par la CI.")}
            onOpen={nothing}
          />
          <Item
            icon={Pin}
            text={L("Staging sleeps at night", "La préproduction dort la nuit")}
            detail={L("The first request takes 40 seconds.", "La première requête prend 40 secondes.")}
            end={<TriangleAlert size={14} strokeWidth={1.5} />}
            onOpen={nothing}
          />
          <Item
            icon={FileText}
            text={L("The path of a request", "Le trajet d’une requête")}
            detail={L("Read before touching the network.", "À lire avant de toucher au réseau.")}
            onOpen={nothing}
          />
        </div>
      </Region>
      <div className="term">
        <p data-kind="typed">{L("> Do the second region", "> Fais la deuxième région")}</p>
        <p>{L("No terraform apply by hand: opening a plan", "Pas de terraform apply à la main : j’ouvre un plan")}</p>
      </div>
    </>
  );
}

function Meeting({ L, t }: { L: Say; t: Text }) {
  const said: [string, string][] = [
    ["Marie Laurent", L("From now on, no deploy without two people online.", "Désormais, pas de déploiement sans deux personnes en ligne.")],
    ["Tomas Berg", L("And we need a written rollback.", "Et il nous faut une procédure de retour arrière écrite.")],
    ["Alexandre", L("I’ll write it. Who warns the partners?", "Je l’écris. Qui prévient les partenaires ?")],
  ];
  return (
    <>
      <div className="said">
        {said.map(([speaker, text], id) => (
          <TranscriptRow key={speaker} line={{ id, speaker, text }} timed={false} />
        ))}
      </div>
      <div className="a-items">
        <Item
          icon={Signpost}
          text={L("No deploy without two people online", "Pas de déploiement sans deux personnes en ligne")}
          detail={t("entry.decision")}
          onOpen={nothing}
        />
        <Item
          lead={<StatusGlyph status="planned" />}
          text={L("Write the rollback procedure", "Écrire la procédure de retour arrière")}
          detail={L("New topic", "Nouveau sujet")}
          onOpen={nothing}
        />
        <Item
          icon={CircleHelp}
          text={L("Who warns the partners?", "Qui prévient les partenaires ?")}
          detail={L("New question", "Nouvelle question")}
          onOpen={nothing}
        />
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
  const pick = (text: string, on = true) => (
    <Checkbox checked={on} onChange={nothing}>
      {text}
    </Checkbox>
  );
  return (
    <>
      <div className="picks">
        {rows.map(([title]) => (
          <Fragment key={title}>{pick(title)}</Fragment>
        ))}
        {pick(L("Fewer alerts at night", "Moins d’alertes la nuit"), false)}
      </div>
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
    </>
  );
}

const ALL = { week: Week, session: Session, note: Note, people: People, knowledge: Knowledge, meeting: Meeting, report: Report };

const MOVES = new Set(["session", "note"]);

/** Each piece as HTML. It is a picture: out of the way of the keyboard and of screen readers, the text beside it says it. */
export function fragments(language: Language): Record<string, string> {
  const L: Say = (english, french) => (language === "fr" ? french : english);
  const t = texts(language);
  return Object.fromEntries(
    Object.entries(ALL).map(([name, Piece]) => [
      name,
      `<div class="app" data-piece="${name}"${MOVES.has(name) ? " data-clock" : ""} aria-hidden="true" inert>${renderToStaticMarkup(
        <StringsProvider value={t}>
          <Piece L={L} t={t} />
        </StringsProvider>,
      )}</div>`,
    ]),
  );
}

const GLYPHS = { arrow: ArrowRight, lock: Lock, moon: Moon, sun: Sun };

/** An icon of the app, for the pages around. */
export const icon = (name: keyof typeof GLYPHS): string => {
  const Glyph = GLYPHS[name];
  return renderToStaticMarkup(<Glyph size={16} strokeWidth={1.75} aria-hidden />);
};
