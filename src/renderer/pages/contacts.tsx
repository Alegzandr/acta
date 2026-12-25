import { Search, UserRound } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { ContactLevel, ContactSummary } from "../../core/model.ts";
import { NAME_MAX } from "../../shared/limits.ts";
import { iconOf } from "../commands/icons.ts";
import { useCommandItem } from "../commands/menu-item.ts";
import { runCommand, useCommands } from "../commands/use-commands.ts";
import { createContact } from "../contacts/actions.ts";
import { ContactReader } from "../contacts/reader.tsx";
import { useApp } from "../context.ts";
import { useQuery } from "../data.ts";
import {
  Button,
  groupKeys,
  Item,
  ListGroup,
  ListPage,
  type MenuOpener,
  NoMatch,
  Page,
  PageHead,
  PageState,
  ReaderPage,
  Segmented,
  TextField,
  ToolLine,
} from "../design/index.ts";
import { useGroupFolds } from "../group-folds.ts";
import { useChoice } from "../list-keys.ts";
import { usePane } from "../pane.ts";
import { details, pageGroups } from "../people.ts";
import { useActiveProject, usePageProject, usePlaces } from "../places.ts";
import { useView } from "../record/views.ts";
import { useMenu } from "../vault/use-menu.tsx";
import { Loaded } from "./loaded.tsx";

export function ContactPage({ id }: { id: number }) {
  const { t, go } = useApp();
  const query = useQuery("people.contact", { id });
  usePageProject(query.data?.level.projectId ?? null);
  return (
    <Loaded query={query}>
      {(contact) => (
        <ReaderPage crumbs={[{ label: t("contacts.title"), onOpen: () => go({ page: "contacts" }) }]}>
          <ContactReader
            contact={contact}
            onGone={(into) => go(into === null ? { page: "contacts" } : { page: "contact", id: into })}
          />
        </ReaderPage>
      )}
    </Loaded>
  );
}

export function ContactsPage() {
  return <Loaded query={useQuery("people.contacts", null)}>{(all) => <Contacts all={all} />}</Loaded>;
}

interface View {
  scope: "project" | "all";
  chosen: number | null;
  folded: string[];
}

const keyOf = ({ projectId, epicId }: ContactLevel) => `${projectId} ${epicId}`;

function Contacts({ all }: { all: ContactSummary[] }) {
  const app = useApp();
  const pane = usePane();
  const { t, go } = app;
  const places = usePlaces();
  const project = useActiveProject();
  const [view, setView] = useView<View>("contacts", { scope: "all", chosen: null, folded: [] });
  const [query, setQuery] = useState("");
  const [naming, setNaming] = useState(false);
  const item = useCommandItem();
  const [menu, openMenu] = useMenu();

  const scope = project === null ? "all" : view.scope;
  const groups = pageGroups(all, places.trees, scope === "all" ? null : project, query);
  const shown = groups.flatMap(({ people }) => people.map(({ contact }) => contact));
  const listed = groups.map(({ level, people }) => ({
    ...{ key: keyOf(level), ids: people.map(({ contact }) => contact.id) },
  }));
  const folds = useGroupFolds({
    ...{ keys: listed.map(({ key }) => key), folded: view.folded, searching: query.trim() !== "" },
    onFold: (folded) => setView({ folded }),
  });
  const openPage = (id: number) => go({ page: "contact", id });
  const at = useChoice({
    ids: shown.map(({ id }) => id),
    groups: folds.stops(listed),
    chosenId: view.chosen,
    onChoose: (chosen) => setView({ chosen }),
    onOpen: openPage,
  });
  const chosen = shown.find(({ id }) => id === at);
  // The contact read here, chosen now or before: a note is for their client. The first row, chosen by no one, says nothing.
  usePageProject(at === view.chosen ? (chosen?.level.projectId ?? null) : null);
  const inFront = useRef(at);
  inFront.current = at;
  useCommands({ "contact.new": { run: () => setNaming(true) } });

  /** The reader beside the list does it, once it shows this one. */
  const rowMenu = (contact: ContactSummary["contact"], from: Parameters<MenuOpener>[0]) => {
    setView({ chosen: contact.id });
    const inReader = (id: string) => item(id, { run: () => inFront.current === contact.id && runCommand(id, null) });
    openMenu(from, contact.name, [
      { label: t("common.open"), icon: iconOf("tab.open"), run: () => openPage(contact.id) },
      item("record.open_new_tab", {
        run: () => go({ page: "contact", id: contact.id }, { newTab: true }),
        keyless: true,
      }),
      "line",
      inReader("contact.merge"),
      "line",
      inReader("contact.rename"),
      inReader("contact.move"),
      "line",
      inReader("contact.delete"),
    ]);
  };

  const level: ContactLevel = { projectId: scope === "all" ? null : project, epicId: null };
  const create = async (name: string) => {
    const id = await createContact(app, name, level);
    if (id === null) return;
    setNaming(false);
    setQuery("");
    setView({ chosen: id, folded: view.folded.filter((key) => key !== keyOf(level)) });
    if (!pane.hasReader()) openPage(id);
  };
  const head = (
    <PageHead
      meta={all.length > 0 && t("contacts.count", { n: all.length })}
      title={t("contacts.title")}
      actions={
        <Button variant="primary" onClick={() => setNaming(true)}>
          {t("contacts.new")}
        </Button>
      }
    />
  );
  const field = naming && (
    <NewContact where={places.levelLabel(t, level)} onCreate={create} onClose={() => setNaming(false)} />
  );
  if (all.length === 0) {
    return (
      <Page head={head}>
        {field ? <div className="a-reader">{field}</div> : <PageState title={t("contacts.empty")} />}
      </Page>
    );
  }
  return (
    <ListPage
      head={head}
      tools={
        <>
          <TextField
            icon={Search}
            aria-label={t("contact.placeholder")}
            placeholder={t("contact.placeholder")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setQuery("");
            }}
          />
          {project !== null && (
            <ToolLine>
              <Segmented
                label={t("contacts.title")}
                value={scope}
                onChange={(next) => setView({ scope: next })}
                options={[
                  { value: "all", label: t("contacts.filter.all") },
                  { value: "project", label: t("contacts.filter.project") },
                ]}
              />
            </ToolLine>
          )}
          {field}
        </>
      }
      detail={
        chosen && (
          <ContactReader
            key={chosen.id}
            contact={chosen}
            onGone={(into) => into !== null && setView({ chosen: into })}
            onHidden={() => {
              if (pane.hasReader()) return false;
              openPage(chosen.id);
              return true;
            }}
          />
        )
      }
    >
      {shown.length === 0 && (
        <NoMatch onClear={query.trim() ? () => setQuery("") : undefined}>
          {query.trim()
            ? t("contacts.no_match", { query: query.trim() })
            : t("contacts.none_here", { project: places.levelLabel(t, level) })}
        </NoMatch>
      )}
      {groups.map(({ level: group, people }) => (
        // biome-ignore lint/a11y/noStaticElementInteractions: the keys of its header and its rows
        <section key={keyOf(group)} onKeyDown={groupKeys}>
          <ListGroup title={places.levelLabel(t, group)} count={people.length} fold={folds.header(keyOf(group))} />
          <div className="a-items">
            {folds.isOpen(keyOf(group)) &&
              people.map(({ contact, open }) => (
                <Item
                  key={contact.id}
                  icon={UserRound}
                  text={contact.name}
                  detail={details(contact)}
                  selected={contact.id === at}
                  onMenu={(from) => rowMenu(contact, from)}
                  end={open > 0 && t("contact.open_count", { n: open })}
                  onOpen={() => {
                    setView({ chosen: contact.id });
                    if (!pane.hasReader()) openPage(contact.id);
                  }}
                />
              ))}
          </div>
        </section>
      ))}
      {menu}
    </ListPage>
  );
}

/** Only a name: the rest is added on the contact, and a namesake is said there. */
function NewContact({ where, onCreate, onClose }: { where: string; onCreate(name: string): void; onClose(): void }) {
  const { t } = useApp();
  const [name, setName] = useState("");
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => box.current?.querySelector("input")?.focus(), []);
  return (
    <div ref={box} className="a-field-open" data-keys="own">
      <TextField
        icon={UserRound}
        aria-label={t("contacts.new")}
        placeholder={`${t("contact.name_placeholder")}, ${t("contact.new_in", { level: where })}`}
        maxLength={NAME_MAX}
        value={name}
        onChange={(e) => setName(e.target.value)}
        onBlur={() => !name.trim() && document.hasFocus() && onClose()}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Escape") onClose();
          else if (e.key === "Enter" && name.trim()) onCreate(name);
        }}
      />
    </div>
  );
}
