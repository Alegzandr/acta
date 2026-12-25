/** The message that is read, over any page, and the word said when an agent has left one. */
import { lazy, Suspense, useEffect, useRef } from "react";
import { isAgent } from "../../core/model.ts";
import { ABOUT } from "../../shared/providers.ts";
import { useApp } from "../context.ts";
import { useQuery } from "../data.ts";
import { reading } from "./open.ts";

/** Loaded when a message is first read. */
const MessageDialog = lazy(() => import("./dialog.tsx").then((module) => ({ default: module.MessageDialog })));

/** Mounted once. */
export function MessagesLayer() {
  const { t, toast } = useApp();
  const heads = useQuery("messages.heads", null).data;
  const open = reading.use();
  /** When each was written, as last seen. Those there at launch are on their pages. */
  const seen = useRef<Map<number, number> | null>(null);
  useEffect(() => {
    if (!heads) return;
    const before = seen.current;
    // One that is gone stays known: it may be put back.
    seen.current = new Map([...(before ?? []), ...heads.map(({ id, at }) => [id, at] as const)]);
    if (!before) return;
    for (const { id, at, by, owner, names } of heads) {
      if (!isAgent(by) || at <= (before.get(id) ?? 0) || reading.get()?.id === id) continue;
      const agent = ABOUT[by].name;
      toast(
        names.length > 0
          ? t("message.ready", { agent, names: names.join(", ") })
          : t("message.ready_nobody", { agent }),
        {
          label: t("message.read"),
          run: () => reading.set({ owner, id }),
        },
      );
    }
  }, [heads, t, toast]);
  if (!open) return null;
  return (
    <Suspense>
      <MessageDialog key={open.id} {...open} onClose={() => reading.set(null)} />
    </Suspense>
  );
}
