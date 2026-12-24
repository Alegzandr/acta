import type { LucideIcon } from "lucide-react";
import { Pencil, Search, Trash2 } from "lucide-react";
import type { ReactNode } from "react";
import { IconButton, Segmented, TextField } from "../components/controls";
import { Item, type MenuOpener } from "../components/page";
import { useStrings } from "../strings";
import { ListPage, type ListPageProps, ToolLine } from "./list";

export type NoteRow = {
  id: string;
  /** The first line, or the first words. */
  text: string;
  /** "10 min ago · Report to Marie", or where a filed note went. */
  detail: ReactNode;
};

/** Where a note can go: what the File... picker lists, in its order. */
export type Destination = { id: string; icon: LucideIcon; title: string; path?: string; keys?: string };

type InboxPageProps = {
  head: ReactNode;
  composer: ReactNode;
  filter: "open" | "filed";
  onFilter: (filter: "open" | "filed") => void;
  /** The Report to filter, once a note has one. */
  filters?: ReactNode;
  notes: NoteRow[];
  selected?: string;
  onSelect: (id: string) => void;
  onMenu?: (id: string, at: Parameters<MenuOpener>[0]) => void;
  /** Under the rows: the older ones. */
  more?: ReactNode;
  reading?: ListPageProps["reading"];
  note?: {
    body: ReactNode;
    meta: ReactNode;
    /** Files of the note. */
    attachments?: ReactNode;
    /** Being corrected: the editor is the body. */
    editing?: boolean;
    /** Absent where nothing can be corrected: a filed note. */
    onEdit?: () => void;
    onDelete: () => void;
    actions?: ReactNode;
  };
  /** Absent on a filed note, which says where it went instead. */
  filing?: {
    query: string;
    onQuery: (query: string) => void;
    destinations: Destination[];
    onFile: (id: string) => void;
  };
};

export function InboxPage(props: InboxPageProps) {
  const t = useStrings();
  const { note, filing } = props;
  return (
    <ListPage
      head={props.head}
      reading={props.reading}
      tools={
        <>
          {props.composer}
          <ToolLine>
            <Segmented
              label={t("tree.inbox")}
              value={props.filter}
              onChange={props.onFilter}
              options={[
                { value: "open", label: t("inbox.filter.open") },
                { value: "filed", label: t("inbox.filter.filed") },
              ]}
            />
            {props.filters}
          </ToolLine>
        </>
      }
      detail={
        note && (
          <div className="a-reader">
            <div className="a-note-meta">
              {note.meta}
              <span>
                {note.actions}
                {note.onEdit && <IconButton icon={Pencil} label={t("common.edit")} keys="E" onClick={note.onEdit} />}
                <IconButton icon={Trash2} label={t("common.delete")} keys="Del" onClick={note.onDelete} />
              </span>
            </div>
            <div className={note.editing ? "a-note" : "a-prose a-note"} data-role="lead">
              {note.body}
            </div>
            <div className="a-note-files">{note.attachments}</div>
            {filing && (
              <section className="a-file" aria-label={t("inbox.file_to")}>
                <TextField
                  icon={Search}
                  placeholder={t("inbox.file_to")}
                  value={filing.query}
                  data-file-field
                  onChange={(e) => filing.onQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") filing.onQuery("");
                    if (e.key === "Enter" && !e.repeat && !e.nativeEvent.isComposing && filing.destinations[0])
                      filing.onFile(filing.destinations[0].id);
                  }}
                />
                <div className="a-items">
                  {filing.destinations.map((to) => (
                    <Item
                      key={to.id}
                      icon={to.icon}
                      text={to.title}
                      detail={to.path}
                      end={to.keys}
                      onOpen={() => filing.onFile(to.id)}
                    />
                  ))}
                </div>
              </section>
            )}
          </div>
        )
      }
    >
      {props.notes.length === 0 && (
        <p className="a-quiet">{t(props.filter === "open" ? "inbox.empty" : "inbox.filed_empty")}</p>
      )}
      <div className="a-items">
        {props.notes.map((row) => (
          <Item
            key={row.id}
            text={row.text}
            wrap
            detail={row.detail}
            selected={row.id === props.selected}
            onOpen={() => props.onSelect(row.id)}
            onMenu={props.onMenu && ((at) => props.onMenu?.(row.id, at))}
          />
        ))}
      </div>
      {props.more}
    </ListPage>
  );
}
