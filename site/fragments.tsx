/**
 * Pieces of the app for the first page: its own components, drawn once when the site is built, on the mission of the
 * films. Nothing here looks like Acta by imitation, so a change of its design changes the site too. What moves is in
 * `home.css`, by the `data-step` of each piece.
 */
import {
  CircleHelp,
  Moon,
  Sun,
  UserRound,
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
  const [platform, partners] = [
    L("Orders platform", "Plateforme commandes"),
    L("Partner API", "API partenaires"),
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

function Report({ L, t }: { L: Say; t: Text }) {
  const rows: [string, Status, string][] = [
    [L("502 errors at each deploy", "Erreurs 502 à chaque déploiement"), "active", L("Dec 31, 2026", "31 déc. 2026")],
    [L("CI without AWS keys", "CI sans clé AWS"), "done", ""],
    [L("Cut the NAT gateway bill", "Réduire la facture NAT"), "active", L("Dec 26, 2026", "26 déc. 2026")],
  ];
  return (
    <>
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

const ALL = { week: Week, session: Session, report: Report };

/** Each piece as HTML. It is a picture: out of the way of the keyboard and of screen readers, the text beside it says it. */
export function fragments(language: Language): Record<string, string> {
  const L: Say = (english, french) => (language === "fr" ? french : english);
  const t = texts(language);
  return Object.fromEntries(
    Object.entries(ALL).map(([name, Piece]) => [
      name,
      `<div class="app" data-piece="${name}"${name === "session" ? " data-clock" : ""} aria-hidden="true" inert>${renderToStaticMarkup(
        <StringsProvider value={t}>
          <Piece L={L} t={t} />
        </StringsProvider>,
      )}</div>`,
    ]),
  );
}

const GLYPHS = { moon: Moon, sun: Sun };

/** An icon of the app, for the pages around. */
export const icon = (name: keyof typeof GLYPHS): string => {
  const Glyph = GLYPHS[name];
  return renderToStaticMarkup(<Glyph size={16} strokeWidth={1.75} aria-hidden />);
};
