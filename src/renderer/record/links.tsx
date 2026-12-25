/** The links of a project, under its facts: a click opens one in the browser, their menu does the rest. */
import { ArrowLeft, ArrowRight, ExternalLink, Link } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import {
  cleanLinks,
  LINK_NAME_MAX,
  LINK_URL_MAX,
  LINKS_MAX,
  linkAddress,
  linkHost,
  type ProjectLink,
} from "../../shared/project-links.ts";
import { act } from "../act.ts";
import { useCommandItem } from "../commands/menu-item.ts";
import { type CommandHandlers, useCommands } from "../commands/use-commands.ts";
import { type AppContext, useApp } from "../context.ts";
import { AddFact, Button, Dialog, DialogForm, FieldNote, Labelled, LinkRow, TextField } from "../design/index.ts";
import { linksChange } from "../steps.ts";
import { useMenu } from "../vault/use-menu.tsx";
import { addressTip } from "./link-tip.ts";

/** Kept as the store keeps them, so that undo finds what it expects. */
async function save(
  app: AppContext,
  projectId: number,
  from: ProjectLink[],
  to: ProjectLink[],
  done?: string,
): Promise<boolean> {
  const links = cleanLinks(to);
  if (!links) return false;
  const written = await act(
    app,
    "records.setLinks",
    { projectId, links },
    { change: () => linksChange(projectId, from, links), done: () => done ?? null },
  );
  return "ok" in written;
}

interface Links {
  /** In the line of facts, while there is no link. */
  fact: ReactNode;
  row: ReactNode;
  commands: CommandHandlers;
  layer: ReactNode;
}

export function useLinks(projectId: number, links: ProjectLink[]): Links {
  const app = useApp();
  const { t } = app;
  const item = useCommandItem();
  const [menu, openMenu] = useMenu();
  /** The place of the one being changed; the end of the list for a new one. */
  const [editing, setEditing] = useState<number | null>(null);
  const row = useRef<HTMLDivElement>(null);
  const add = () => setEditing(links.length);
  const full = links.length >= LINKS_MAX;

  /** Where the keyboard goes once the row holds `count` links: to the neighbour of one that left, to one that moved. */
  const [next, setNext] = useState<{ at: number; count: number } | null>(null);
  useEffect(() => {
    if (!next || editing !== null || links.length !== next.count) return;
    setNext(null);
    row.current?.querySelectorAll<HTMLElement>("button")[next.at]?.focus();
  }, [next, editing, links]);

  const remove = async (at: number) => {
    const name = links[at]?.name ?? "";
    const count = links.length - 1;
    if (await save(app, projectId, links, links.toSpliced(at, 1), t("links.removed", { name }))) {
      setNext({ at: Math.min(at, count - 1), count });
    }
  };
  const move = async (at: number, to: number) => {
    const one = links[at];
    if (one && (await save(app, projectId, links, links.toSpliced(at, 1).toSpliced(to, 0, one)))) {
      setNext({ at: to, count: links.length });
    }
  };
  const keep = async (at: number, link: ProjectLink) => {
    const saved = await save(app, projectId, links, links.toSpliced(at, 1, link));
    // The button that adds the first one goes with it. The other stays, for the next.
    if (saved && links.length === 0) setNext({ at: 0, count: 1 });
    return saved;
  };

  useCommands(
    (focused) => {
      const at = Number(focused.dataset.link);
      return { "record.rename": { run: () => setEditing(at) }, "record.delete": { run: () => void remove(at) } };
    },
    (focus) => {
      const link = focus.closest<HTMLElement>("[data-link]");
      return row.current?.contains(link) ? link : null;
    },
  );

  return {
    fact: links.length === 0 && <AddFact label={t("links.one")} onAdd={add} />,
    row: links.length > 0 && (
      <LinkRow
        ref={row}
        label={t("links.title")}
        links={links.map(({ name, url }) => ({ name, tooltip: addressTip(url) }))}
        onOpen={(at) => void window.acta.openLink(links[at]?.url ?? "")}
        onMenu={(at, place) => {
          const link = links[at];
          if (!link) return;
          openMenu(place, link.name, [
            { label: t("md.open_link"), icon: ExternalLink, run: () => void window.acta.openLink(link.url) },
            {
              label: t("md.copy_link"),
              icon: Link,
              run() {
                void window.acta.copyText(link.url);
                app.toast(t("common.copied"));
              },
            },
            "line",
            item("record.rename", { label: t("links.edit"), run: () => setEditing(at) }),
            {
              ...{ label: t("links.move_left"), icon: ArrowLeft, disabled: at === 0 },
              run: () => void move(at, at - 1),
            },
            {
              ...{ label: t("links.move_right"), icon: ArrowRight, disabled: at === links.length - 1 },
              run: () => void move(at, at + 1),
            },
            "line",
            item("record.delete", { run: () => void remove(at) }),
          ]);
        }}
        {...(!full && { add: { label: t("links.add"), onAdd: add } })}
      />
    ),
    commands: { "project.link_add": { run: add, disabled: full } },
    layer: (
      <>
        {menu}
        {editing !== null && (
          <LinkDialog link={links[editing]} onSave={(link) => keep(editing, link)} onClose={() => setEditing(null)} />
        )}
      </>
    ),
  };
}

interface DialogProps {
  /** Absent for a new one. */
  link: ProjectLink | undefined;
  onSave(link: ProjectLink): Promise<boolean>;
  onClose(): void;
}

function LinkDialog({ link, onSave, onClose }: DialogProps) {
  const { t } = useApp();
  const [address, setAddress] = useState(link?.url ?? "");
  const [name, setName] = useState(link?.name ?? "");
  const [wrong, setWrong] = useState(false);
  const saving = useRef(false);
  const url = linkAddress(address);
  const submit = async () => {
    if (url === null) return setWrong(true);
    if (saving.current) return;
    saving.current = true;
    const saved = await onSave({ name, url });
    saving.current = false;
    if (saved) onClose();
  };
  const title = t(link ? "links.edit" : "links.add");
  return (
    <Dialog label={title} onClose={onClose}>
      <DialogForm
        title={title}
        onSubmit={() => void submit()}
        actions={
          <>
            <Button onClick={onClose}>{t("common.cancel")}</Button>
            <Button type="submit" variant="primary" disabled={!address.trim()}>
              {t("common.save")}
            </Button>
          </>
        }
      >
        <Labelled label={t("links.address")}>
          <TextField
            data-autofocus
            aria-label={t("links.address")}
            placeholder="https://"
            value={address}
            maxLength={LINK_URL_MAX}
            invalid={wrong}
            onChange={(e) => {
              setWrong(false);
              setAddress(e.target.value);
            }}
          />
        </Labelled>
        {wrong && <FieldNote tone="danger">{t("links.invalid")}</FieldNote>}
        <Labelled label={t("links.name")}>
          <TextField
            aria-label={t("links.name")}
            placeholder={url === null ? t("links.name_placeholder") : linkHost(url)}
            value={name}
            maxLength={LINK_NAME_MAX}
            onChange={(e) => setName(e.target.value)}
          />
        </Labelled>
      </DialogForm>
    </Dialog>
  );
}
