import { Mail, MessageSquare } from "lucide-react";
import type { Owner } from "../../core/model.ts";
import { useApp } from "../context.ts";
import { useQuery } from "../data.ts";
import { Item, Region } from "../design/index.ts";
import { appName, useMailApp } from "./app-name.ts";
import { reading } from "./open.ts";

/** What waits on a page to be read and sent. Nothing when there is none. */
export function MessagesSection({ owner }: { owner: Owner }) {
  const { t } = useApp();
  const messages = useQuery("messages.of", owner).data;
  const mailApp = useMailApp();
  if (!messages?.length) return null;
  return (
    <Region title={t("message.section")} fold="messages" count={messages.length}>
      <div className="a-items">
        {messages.map(({ id, channel, subject, text, to, opened }) => (
          <Item
            key={id}
            icon={channel === "mail" ? Mail : MessageSquare}
            text={(channel === "mail" && subject) || text.replace(/\s+/g, " ")}
            focusKey={`message:${id}`}
            detail={[
              ...(opened ? [t("message.opened", { app: appName(t, opened, mailApp ?? "") })] : []),
              to.length > 0
                ? t("message.to_names", { names: to.map(({ name }) => name).join(", ") })
                : t("message.no_one"),
            ].join(" · ")}
            onOpen={() => reading.set({ owner, id })}
          />
        ))}
      </div>
    </Region>
  );
}
