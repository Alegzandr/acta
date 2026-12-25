import { createRoot } from "react-dom/client";
import { App } from "./app.tsx";
import { CrashScreen } from "./crash.tsx";
import { giveFirst } from "./data.ts";
import "./design/index.css";
import { pushUndo } from "./undo.ts";
import { openBench, saveNow } from "./workbench/bench.ts";
import { openPlaces, savePlaces } from "./workbench/kept-place.ts";
import { hasView } from "./workbench/views.ts";

const root = document.getElementById("root");
if (root) {
  const info = await window.acta.info();
  giveFirst(info.first);
  openBench(info.preferences.layout, {
    has: hasView,
    save: (layout) => void window.acta.setPreferences({ layout }),
    onStep: pushUndo,
  });
  openPlaces(info.preferences.places, (places) => void window.acta.setPreferences({ places }));
  window.addEventListener("beforeunload", () => {
    saveNow();
    savePlaces();
  });
  createRoot(root).render(
    <CrashScreen language={info.preferences.language}>
      <App info={info} />
    </CrashScreen>,
  );
}
