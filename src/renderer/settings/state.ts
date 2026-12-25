/** What Settings shows that lives longer than its page. */
import type { SetupStates } from "../../shared/agent-setup.ts";
import { type NetworkAnswer, type NetworkPlace, placesFor } from "../../shared/network.ts";
import type { Provider } from "../../shared/providers.ts";
import type { AppContext } from "../context.ts";
import { store } from "../store.ts";
import { forgetPlace } from "../workbench/kept-place.ts";

export const SECTIONS = [
  "appearance",
  "profile",
  "claude",
  "folders",
  "browser",
  "voice",
  "vault",
  "network",
  "data",
  "about",
] as const;
export type Section = (typeof SECTIONS)[number];

/** Where Settings was asked to open: a section, and the field to type in. */
export const wanted = store<{ section: Section; field?: string } | null>(null);
export function openSettings({ go }: Pick<AppContext, "go">, section: Section, field?: string): void {
  forgetPlace({ page: "settings" });
  wanted.set({ section, ...(field && { field }) });
  go({ page: "settings" });
}

/** Of the agents that are on. */
export const setups = store<SetupStates>({});
window.acta.agents.onSetups(setups.set);
void window.acta.agents.setups().then(setups.set);

/** A question about an agent, asked over whatever page is shown. `add` and `off`: whether Acta works with it. */
export const setupDialog = store<{ ask: "install" | "remove" | "add" | "off"; agent: Provider } | null>(null);

export type Checks = Partial<Record<NetworkPlace, NetworkAnswer | "running">>;
/** Empty until the connection was tested. */
export const checks = store<Checks>({});
window.acta.network.onAnswer((place, answer) => {
  // The answers of a test that was forgotten say nothing about what applies now.
  if (checks.get()[place] === "running") checks.set({ ...checks.get(), [place]: answer });
});

export const isTesting = (found = checks.get()): boolean => Object.values(found).includes("running");

let testing: Promise<void> | null = null;
/** Asked for while another is still answering: once, however often it is pressed. */
let next = false;
export function testNetwork(agents: readonly Provider[] = ["claude"]): void {
  if (isTesting()) return;
  const start = () => {
    checks.set(Object.fromEntries(placesFor(agents).map(({ id }) => [id, "running"])));
    testing = window.acta.network.test().finally(() => {
      testing = null;
    });
  };
  // One that was forgotten may still be answering.
  if (!testing) start();
  else if (!next) {
    next = true;
    void testing.then(() => {
      next = false;
      start();
    });
  }
}
