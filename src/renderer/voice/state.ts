/** Dictation as the whole page shares it: what the app's process knows, and the one take. */
import type { Preferences } from "../../shared/preferences.ts";
import { MODEL_BYTES, type ModelId, type VoiceState } from "../../shared/voice.ts";
import { store } from "../store.ts";
import { Dictation } from "./dictation.ts";
import { openMicrophone } from "./microphone.ts";

export const voice = store<VoiceState | null>(null);
window.acta.voice.onState(voice.set);

let looked = false;
/** `computer`: also what suits it, which takes a moment the first time. */
export async function lookAtVoice(computer: boolean): Promise<void> {
  looked = true;
  voice.set(await window.acta.voice.state(computer));
}
export const lookOnce = () => void (looked || lookAtVoice(false));

export const dictation = new Dictation({
  engine: window.acta.voice,
  open: openMicrophone,
  device: () => voice.get()?.microphone ?? null,
});

// What was pressed is let go anywhere. macOS says nothing of a letter let go while Cmd is held.
const LET_GO = [" ", "Control", "Shift", "Meta"];
window.addEventListener("keyup", ({ key }) => LET_GO.includes(key) && dictation.up(), true);
for (const event of ["pointerup", "pointercancel", "blur"]) window.addEventListener(event, () => dictation.up(), true);

/** The dialog of the first use. */
export const setup = store(false);

/** What the microphone does when pressed. */
export function readiness({ voice: chosen }: Preferences, state: VoiceState | null): "ready" | "setup" | "downloading" {
  const { engine, model } = chosen;
  if (engine === "whisper" && model && (state === null || state.models[model] === "ready")) return "ready";
  return state?.download ? "downloading" : "setup";
}

export const downloaded = (model: ModelId, done: number | null) =>
  done === null ? 100 : Math.floor((done / MODEL_BYTES[model]) * 100);
