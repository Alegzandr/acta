/** The zoom the window applies, told by the main process. */
import type { ZoomState } from "../shared/zoom.ts";
import { store } from "./store.ts";

export const zoom = store<ZoomState>({ applied: 100, limit: 200 });
window.acta.onZoom(zoom.set);
void window.acta.zoom().then(zoom.set);
