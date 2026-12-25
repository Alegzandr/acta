/** The screens of the sessions shown so far. Each leaves with its session. */

import type { Instance } from "../../shared/sessions.ts";
import { comingWithFocus, sessions } from "../sessions.ts";
import { Screen, type ScreenOptions } from "./screen.ts";

export const screens = new Map<string, Screen>();

export function screenOf(instance: Instance, options: ScreenOptions): Screen {
  const held = screens.get(instance.key);
  if (held?.run === instance.run) return held;
  held?.dispose();
  const screen = new Screen(instance, options);
  screens.set(instance.key, screen);
  return screen;
}

window.acta.sessions.onData((key, run, text) => {
  const screen = screens.get(key);
  if (screen?.run === run) screen.write(text);
});

sessions.subscribe(() => {
  const { instances } = sessions.get();
  for (const [key, screen] of screens) {
    const instance = instances.find((i) => i.key === key);
    if (!instance || instance.run !== screen.run) {
      // Started again from the terminal itself: the next screen goes on.
      if (instance && screen.focused) comingWithFocus.add(key);
      screen.dispose();
      screens.delete(key);
    } else if (instance.state.phase === "ended") screen.end();
  }
});

new MutationObserver(() => {
  for (const screen of screens.values()) screen.restyle();
}).observe(document.documentElement, { attributeFilter: ["data-theme"] });
