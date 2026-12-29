/**
 * The diagrams of the first page, and its icons, which are the app's. A diagram shows an idea, never a screen: what is
 * on a screen of Acta is a picture of the real app (film/shots.mjs). They are drawn once, when the site is built.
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
  Globe,
  HardDrive,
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
  X,
} from "lucide-react";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

type Language = "en" | "fr";
type Say = (english: string, french: string) => string;

const Glyph = ({ of: Shape }: { of: LucideIcon }) => <Shape size={16} strokeWidth={1.75} />;

/** Someone or something of a diagram, and its name. Without an icon, it is Acta. */
const Node = ({ of: Shape, children }: { of?: LucideIcon; children: ReactNode }) => (
  <div className="node">
    {Shape ? (
      <span className="tile">
        <Shape size={26} strokeWidth={1.5} />
      </span>
    ) : (
      <span className="logo" />
    )}
    <strong>{children}</strong>
  </div>
);

/** Three sessions of an agent, some days apart: each on its own, or all on the same memory. */
const Sessions = ({ L, children }: { L: Say; children: ReactNode }) => (
  <>
    {[L("Monday", "Lundi"), L("Wednesday", "Mercredi"), L("Friday", "Vendredi")].map((day) => (
      <Node key={day} of={Bot}>
        {day}
      </Node>
    ))}
    <i />
    <i />
    <i />
    {children}
  </>
);
const Without = ({ L }: { L: Say }) => (
  <Sessions L={L}>
    {[1, 2, 3].map((n) => (
      <p key={n} className="lost">
        {L("Explain again", "Réexpliquer")}
      </p>
    ))}
  </Sessions>
);
const With = ({ L }: { L: Say }) => (
  <Sessions L={L}>
    <p className="memory">
      <span className="logo" />
      <span>
        <strong>Acta</strong> {L("State, decisions, questions", "État, décisions, questions")}
      </span>
    </p>
  </Sessions>
);

const Folders = ({ L }: { L: Say }) => (
  <>
    <Node of={Folder}>{L("Your folder", "Votre dossier")}</Node>
    <span className="arrow" />
    <Node>{L("Your project", "Votre projet")}</Node>
  </>
);

const Agents = () => (
  <>
    <span className="logo" />
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      {[16.7, 50, 83.3].map((y) => (
        <path key={y} d={`M0 50 C50 50 50 ${y} 100 ${y}`} vectorEffect="non-scaling-stroke" />
      ))}
    </svg>
    <div className="names">
      {["Claude Code", "Codex", "Gemini"].map((name) => (
        <p key={name}>{name}</p>
      ))}
    </div>
  </>
);

const Work = ({ L }: { L: Say }) => (
  <>
    <Node of={Bot}>{L("Your agent", "Votre agent")}</Node>
    <div className="both">
      <span>{L("reads", "lit")}</span>
      <span className="arrow" data-back />
      <span className="arrow" />
      <span>{L("writes", "note")}</span>
    </div>
    <Node>Acta</Node>
  </>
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
  ...{ without: Without, with: With },
  // How it works
  ...{ folder: Folders, plug: Agents, agent: Work },
  where: Where,
};

/** Each diagram as HTML, out of the way of the keyboard and of screen readers: the text beside it says it. */
export function fragments(language: Language): Record<string, string> {
  const L: Say = (english, french) => (language === "fr" ? french : english);
  return Object.fromEntries(
    Object.entries(ALL).map(([name, Piece]) => [
      name,
      `<div class="drawn" data-piece="${name}" aria-hidden="true">${renderToStaticMarkup(<Piece L={L} />)}</div>`,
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
