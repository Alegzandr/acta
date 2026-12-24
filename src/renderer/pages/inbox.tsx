import { compactTime } from "../../shared/i18n/time.ts";
import { useApp } from "../context.ts";
import { useQuery } from "../data.ts";
import { Column, Item, Page, PageHead, PageState } from "../design/index.ts";
import { Loaded } from "./loaded.tsx";

const nothing = () => {};

export function InboxPage({ id }: { id: number }) {
  const { t, preferences } = useApp();
  return (
    <Loaded query={useQuery("timeline.inbox", { id })}>
      {(notes) => (
        <Page head={<PageHead title={t("tree.inbox")} />}>
          {notes.total === 0 ? (
            <PageState title={t("inbox.empty")} />
          ) : (
            <Column scroll>
              <div className="a-items">
                {notes.items.map((note) => (
                  <Item
                    key={note.id}
                    text={note.text}
                    wrap
                    end={compactTime(preferences.language, note.createdAt)}
                    onOpen={nothing}
                  />
                ))}
              </div>
            </Column>
          )}
        </Page>
      )}
    </Loaded>
  );
}
