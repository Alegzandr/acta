import { Plus } from "lucide-react";
import { useState } from "react";
import type { Owner } from "../../core/model.ts";
import { useApp } from "../context.ts";
import { usePaged } from "../data.ts";
import { Button, IconButton, Transcripts } from "../design/index.ts";
import { usePlaces } from "../places.ts";
import { dayText } from "./model.ts";
import { openAddTranscript } from "./open.ts";

/** A project can have one a day. */
export const LISTED = 8;

/** The transcripts of a record and of what it holds. Nothing when there are none. */
export function TranscriptsSection({ owner }: { owner: Owner }) {
  const { t, go, preferences } = useApp();
  const places = usePlaces();
  const [pages, setPages] = useState(1);
  const { data } = usePaged("transcripts.under", { owner, limit: LISTED }, pages);
  if (!data?.total) return null;
  return (
    <Transcripts
      items={data.items.map((one) => ({
        id: String(one.id),
        title: one.title,
        from: one.owner.level === owner.level ? undefined : places.title(one.owner),
        date: one.metOn ? dayText(preferences.language, one.metOn) : "",
        processed: one.processed,
      }))}
      total={data.total}
      more={
        data.items.length < data.total && (
          <Button variant="ghost" compact onClick={() => setPages(pages + 1)}>
            {t("common.show_more")}
          </Button>
        )
      }
      end={<IconButton icon={Plus} compact label={t("transcript.add")} onClick={() => openAddTranscript(owner)} />}
      onOpen={(id) => go({ page: "transcript", id: Number(id) })}
    />
  );
}
