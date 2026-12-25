import { createRoot } from "react-dom/client";
import { App } from "./app.tsx";
import { CrashScreen } from "./crash.tsx";
import { call, giveFirst } from "./data.ts";
import "./design/index.css";
import { pushUndo } from "./undo.ts";
import { openBench, saveNow } from "./workbench/bench.ts";
import { openPlaces, savePlaces } from "./workbench/kept-place.ts";
import { hasView } from "./workbench/views.ts";

const root = document.getElementById("root");
if (root) {
  const info = await window.acta.info();
  giveFirst(info.first);
  let files = JSON.stringify(info.openFiles);
  openBench(info.preferences.layout, {
    has: hasView,
    files: info.openFiles,
    save(layout, open) {
      void window.acta.setPreferences({ layout });
      const now = JSON.stringify(open);
      if (now === files || info.openError) return;
      files = now;
      void call("openFiles.keep", open).then((result) => {
        // Not written: the next save tries again.
        if ("error" in result && files === now) files = "";
      });
    },
    onStep: pushUndo,
  });
  openPlaces(info.preferences.places, (places) => void window.acta.setPreferences({ places }));
  window.addEventListener("beforeunload", () => {
    saveNow();
    savePlaces();
  });
  document.documentElement.lang = info.preferences.language;
  createRoot(root).render(
    <CrashScreen language={info.preferences.language}>
      <App info={info} />
    </CrashScreen>,
  );
}
