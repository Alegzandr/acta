/** Types a file, a folder or a commit at the prompt of the page's Claude Code, and leaves the sentence to the user. */
import { type Mention, mentionText } from "../../shared/mention.ts";
import { type Instance, isRunning, ofLaunch, type PageId, parsePage } from "../../shared/sessions.ts";
import { useApp } from "../context.ts";
import { sessionPageOf } from "../session-page.ts";
import { conversationOn, select, sessions, startSession, useSelected, viewOfPage } from "../sessions.ts";
import { currentRoute, go } from "../workbench/bench.ts";
import { focusView } from "../workbench/focus.ts";

const WAIT_MS = 20_000;
const LOOK_MS = 250;

/** Asked for while a session starts, by its page: they go in together. */
const waiting = new Map<PageId, Mention[]>();

export function useMention(): (page: PageId, mention: Mention) => void {
  const { t, info, toast } = useApp();
  const chosen = useSelected();

  return async (page, mention) => {
    const owner = parsePage(page);
    // The terminal shows the sessions of the page in front.
    if (owner && sessionPageOf(currentRoute()) !== page) go({ page: owner.level, id: owner.id });
    const list = waiting.get(page);
    if (list) return void list.push(mention);

    const now = () => conversationOn(page, chosen);
    const { screens } = await import("../terminal/screens.ts");
    const textFor = (mentions: Mention[]) =>
      mentions.map((one) => mentionText(one, now()?.cwd ?? null, info.platform) ?? "").join("");
    /** Past its start, Claude Code takes what is typed even while it works. */
    const started = (instance: Instance) =>
      ofLaunch(sessions.get().live, instance.token) !== undefined || screens.get(instance.key)?.idle;
    const paste = (mentions: Mention[], ready = started): boolean => {
      const instance = now();
      const screen = instance && screens.get(instance.key);
      if (!instance || !screen || !isRunning(instance) || !ready(instance)) return false;
      const text = textFor(mentions);
      if (text) screen.paste(text);
      return true;
    };

    const instance = now();
    if (instance) {
      select(page, instance.key);
      focusView(viewOfPage(page));
    }
    // One that ran already takes it as it takes any key.
    if (paste([mention], () => true)) return;
    const mentions = [mention];
    waiting.set(page, mentions);
    try {
      if (!instance) await startSession(page);
      else if (["ended", "failed", "not_found", "missing"].includes(instance.state.phase)) {
        await window.acta.sessions.restart(instance.key);
      }
      for (const end = performance.now() + WAIT_MS; performance.now() < end; ) {
        await new Promise((done) => window.setTimeout(done, LOOK_MS));
        if (paste(mentions)) return;
      }
      const text = textFor(mentions);
      if (!text) return;
      window.acta.copyText(text);
      toast(t("mention.timeout"));
    } finally {
      waiting.delete(page);
    }
  };
}
