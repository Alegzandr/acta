import { Plus } from "lucide-react";
import type { Owner } from "../../core/model.ts";
import { useApp } from "../context.ts";
import { useQuery } from "../data.ts";
import { IconButton, Transcripts } from "../design/index.ts";
import { usePlaces } from "../places.ts";
import { dayText, sectionRows } from "./model.ts";
import { openAddTranscript } from "./open.ts";

/** The transcripts of a topic, or of an epic and its topics. Nothing when there are none. */
export function TranscriptsSection({ owner }: { owner: Owner }) {
  const { t, go, preferences } = useApp();
  const places = usePlaces();
  const { data } = useQuery("transcripts.under", { owner });
  if (!data?.length) return null;
  return (
    <Transcripts
      items={sectionRows(owner, data).map((one) => ({
        id: String(one.id),
        title: one.title,
        from: one.owner.level === owner.level ? undefined : places.title(one.owner),
        date: one.metOn ? dayText(preferences.language, one.metOn) : "",
        processed: one.processedAt !== null,
      }))}
      end={<IconButton icon={Plus} compact label={t("transcript.add")} onClick={() => openAddTranscript(owner)} />}
      onOpen={(id) => go({ page: "transcript", id: Number(id) })}
    />
  );
}
