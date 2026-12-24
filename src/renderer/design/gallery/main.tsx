import { type ReactNode, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import "../index.css";
import { TooltipLayer } from "../components/controls";
import { Menu } from "../components/overlay";
import { Sheet } from "../components/shell";
import { StringsProvider } from "../strings";
import { translator } from "./catalogue";
import { SamplePalette, SampleProject, SampleTopic } from "./sample";
import { SampleWindow } from "./window";

/**
 * Review the design in a browser, with sample data:
 * `?screen=topic|project&theme=dark|light&lang=en|fr&overlay=palette`.
 */
const query = new URLSearchParams(location.search);
document.documentElement.dataset.theme = query.get("theme") ?? "dark";

const SCREENS: Record<string, () => ReactNode> = {
  topic: () => <SampleTopic />,
  project: () => <SampleProject />,
};

function Gallery() {
  const t = useMemo(() => translator(query.get("lang") === "fr" ? "fr" : "en"), []);
  const [screen, setScreen] = useState(query.get("screen") ?? "topic");
  const [palette, setPalette] = useState(query.get("overlay") === "palette");
  const [menu, setMenu] = useState<{ id: string; anchor: HTMLElement } | null>(null);
  return (
    <StringsProvider value={t}>
      <SampleWindow
        selected={screen}
        onOpen={(id) => id in SCREENS && setScreen(id)}
        onSearch={() => setPalette(true)}
        openMenu={menu?.id}
        onMenu={(id, anchor) => setMenu({ id, anchor })}
      >
        <div className="a-desk-column">
          <Sheet label="Page">{SCREENS[screen]?.()}</Sheet>
        </div>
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
      <TooltipLayer />
    </StringsProvider>
  );
}

const root = document.getElementById("root");
if (root) createRoot(root).render(<Gallery />);
