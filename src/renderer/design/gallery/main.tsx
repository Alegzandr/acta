import { type ReactNode, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import "../index.css";
import { TooltipLayer } from "../components/controls";
import { Menu } from "../components/overlay";
import { FoldsProvider } from "../components/page";
import { Gutter, Sheet } from "../components/shell";
import { StringsProvider } from "../strings";
import { SampleFirstRun, SampleQuestions, SampleTrash } from "./asks";
import { translator } from "./catalogue";
import { SampleApproval, SampleBrowser, SampleDialog, SampleKeyLoss, SampleTranscript, SampleUpdate } from "./exchange";
import {
  SampleCapture,
  SampleContacts,
  SampleDocument,
  SampleInbox,
  SampleKnowledge,
  SampleSettings,
  SampleTerminal,
  SampleVault,
} from "./lists";
import { SampleCommits, SampleDiff, SampleFiles } from "./repo";
import { SamplePalette, SampleProject, SampleTopic } from "./sample";
import { SampleWindow } from "./window";

/**
 * Review the design in a browser, with sample data:
 * `?screen=topic&theme=dark|light&lang=en|fr&overlay=palette|capture&terminal&files&commits&browser
 * &approval=signin|run|locked|late&dialog=create|words|recover|backup|handover|import|transcript&update`,
 * the screens being the keys of SCREENS below.
 */
const query = new URLSearchParams(location.search);
document.documentElement.dataset.theme = query.get("theme") ?? "dark";

const SCREENS: Record<string, () => ReactNode> = {
  topic: () => <SampleTopic />,
  project: () => <SampleProject />,
  inbox: () => <SampleInbox />,
  knowledge: () => <SampleKnowledge />,
  document: () => <SampleDocument />,
  vault: () => <SampleVault />,
  contacts: () => <SampleContacts />,
  settings: () => <SampleSettings />,
  questions: () => <SampleQuestions />,
  trash: () => <SampleTrash />,
  empty: () => <SampleProject empty />,
  diff: () => <SampleDiff />,
  first: () => <SampleFirstRun />,
  transcript: () => <SampleTranscript processed={query.has("processed")} />,
  keyloss: () => <SampleKeyLoss />,
};

function Gallery() {
  const t = useMemo(() => translator(query.get("lang") === "fr" ? "fr" : "en"), []);
  const [screen, setScreen] = useState(query.get("screen") ?? "topic");
  const [palette, setPalette] = useState(query.get("overlay") === "palette");
  const [capture, setCapture] = useState(query.get("overlay") === "capture");
  const [dialog, setDialog] = useState(query.get("dialog"));
  const [terminal, setTerminal] = useState<number | null>(query.has("terminal") ? 480 : null);
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set(query.get("fold")?.split(",")));
  const [menu, setMenu] = useState<{ id: string; anchor: HTMLElement } | null>(null);
  return (
    <StringsProvider value={t}>
      <SampleWindow
        selected={screen}
        bare={screen === "first" || screen === "keyloss"}
        onOpen={(id) => (id === "capture" ? setCapture(true) : id in SCREENS && setScreen(id))}
        onSearch={() => setPalette(true)}
        openMenu={menu?.id}
        onMenu={(id, anchor) => setMenu({ id, anchor })}
      >
        {query.has("files") && (
          <>
            <div className="a-desk-column" style={{ flex: "0 0 280px" }}>
              <SampleFiles />
            </div>
            <Gutter orientation="vertical" label="Files" onDrag={() => {}} onReset={() => {}} />
          </>
        )}
        <div className="a-desk-column">
          <FoldsProvider
            value={{
              folded,
              onToggle: (fold) =>
                setFolded((now) => new Set(now.has(fold) ? [...now].filter((f) => f !== fold) : [...now, fold])),
            }}
          >
            <Sheet label="Page">
              {SCREENS[screen]?.()}
              {query.has("approval") && <SampleApproval kind={query.get("approval") ?? ""} />}
            </Sheet>
          </FoldsProvider>
          {query.has("commits") && (
            <>
              <Gutter orientation="horizontal" label="Commits" onDrag={() => {}} onReset={() => {}} />
              <div style={{ display: "flex", flex: "0 0 340px" }}>
                <SampleCommits />
              </div>
            </>
          )}
        </div>
        {query.has("browser") && (
          <>
            <Gutter orientation="vertical" label="Browser" onDrag={() => {}} onReset={() => {}} />
            <div className="a-desk-column" style={{ flex: "0 0 560px" }}>
              <SampleBrowser />
            </div>
          </>
        )}
        {terminal !== null && (
          <>
            <Gutter
              orientation="vertical"
              label="Terminal"
              onDrag={(delta) => setTerminal((width) => Math.max(280, (width ?? 0) - delta))}
              onReset={() => setTerminal(480)}
            />
            <div className="a-desk-column" style={{ flex: `0 0 ${terminal}px` }}>
              <SampleTerminal />
            </div>
          </>
        )}
      </SampleWindow>
      {menu && (
        <Menu
          label={menu.id}
          anchor={menu.anchor}
          items={[
            { id: "note", label: "Capture a note", keys: "Ctrl+N" },
            { id: "topic", label: "New topic", keys: "Ctrl+T" },
            "line",
            {
              id: "theme",
              label: "Theme",
              submenu: [
                { id: "dark", label: "Dark", checked: true },
                { id: "light", label: "Light", checked: false },
              ],
            },
            { id: "undo", label: "Undo", keys: "Ctrl+Z", disabled: true },
          ]}
          onPick={() => setMenu(null)}
          onClose={() => setMenu(null)}
        />
      )}
      {palette && <SamplePalette onClose={() => setPalette(false)} />}
      {dialog && <SampleDialog kind={dialog} onClose={() => setDialog(null)} />}
      {capture && <SampleCapture onClose={() => setCapture(false)} />}
      <TooltipLayer />
    </StringsProvider>
  );
}

const root = document.getElementById("root");
if (root) createRoot(root).render(query.has("update") ? <SampleUpdate /> : <Gallery />);
