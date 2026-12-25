import { type Owner, ownerId, shortId } from "../../core/model.ts";
import { askAgent } from "../ask-agent.ts";
import type { AppContext } from "../context.ts";
import { store } from "../store.ts";

/** The message that is read, on its page. */
export const reading = store<{ owner: Owner; id: number } | null>(null);

/** Has the agent of the page write to someone: about the page, or to ask a question of it. */
export const writeMessage = (app: AppContext, owner: Owner, question?: number) =>
  void askAgent(
    app,
    ownerId(owner),
    `/acta:message ${question === undefined ? ownerId(owner) : shortId("question", question)}`,
    "message.busy",
  );
