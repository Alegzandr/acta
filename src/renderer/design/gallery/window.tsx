import {
  ArrowLeft,
  ArrowRight,
  Bot,
  Folder,
  Inbox,
  Library,
  MessageCircle,
  PanelLeft,
  Plus,
  Settings,
  SquareTerminal,
  Trash2,
  Users,
} from "lucide-react";
import type { ReactNode } from "react";
import mark from "../../../../assets/icons/acta.png";
import { Icon, IconButton } from "../components/controls";
import { type Status, UnreadDot } from "../components/marks";
import { Shell, Sidebar, StatusBar, StatusItem, Titlebar, TreeRow, type TreeRowProps } from "../components/shell";
import { useStrings } from "../strings";

const nothing = () => {};

type Props = {
  selected: string;
  onOpen: (id: string) => void;
  onSearch: () => void;
  onMenu?: (id: string, a: HTMLElement) => void;
  openMenu?: string;
  /** Before the first project: no tree. */
  bare?: boolean;
  children: ReactNode;
};

/** The window around a page, with the sample projects. */
export function SampleWindow({ selected, onOpen, onSearch, onMenu, openMenu, bare, children }: Props) {
  const t = useStrings();
  const row = (id: string, props: Omit<TreeRowProps, "onOpen">) => (
    <TreeRow key={id} {...props} selected={id === selected} onOpen={() => onOpen(id)} onToggle={nothing} />
  );
  const topic = (id: string, title: string, status: Status, trailing?: ReactNode, depth: 1 | 2 = 2) =>
    row(id, { kind: "topic", title, status, depth, trailing });
  const unread = <UnreadDot label={t("tree.unread")} />;
  const add = { onAdd: nothing, addLabel: t("topic.new") };
  return (
    <Shell
      mark={mark}
      titlebar={
        <Titlebar
          mark={mark}
          menus={["file", "edit", "view", "go", "page", "tools", "help"].map((id) => ({ id, label: t(`menu.${id}`) }))}
          openMenu={openMenu}
          onMenu={onMenu}
          aside={<IconButton icon={PanelLeft} label="Left sidebar" keys="Ctrl+B" pressed />}
          navigation={
            <>
              <IconButton icon={ArrowLeft} label="Back" keys="Alt+Left" />
              <IconButton icon={ArrowRight} label="Forward" keys="Alt+Right" disabled />
            </>
          }
          toggles={
            <>
              <IconButton icon={SquareTerminal} label="Terminal" keys="Ctrl+`" pressed={false} />
              <IconButton icon={MessageCircle} label="Chat" keys="Ctrl+Shift+H" pressed={false} />
              <span style={{ width: 120 }} />
            </>
          }
          searchKeys="Ctrl K"
          onSearch={onSearch}
        />
      }
      sidebar={
        bare ? undefined : (
          <Sidebar
            label={t("view.projects")}
            captureLabel={t("cmd.capture")}
            captureKeys="Ctrl N"
            onCapture={() => onOpen("capture")}
            actions={<IconButton icon={Plus} compact label={t("cmd.new_project")} />}
            pinned={
              <>
                {row("contacts", { kind: "place", title: t("contacts.title"), icon: Users })}
                {row("trash", { kind: "place", title: t("tree.trash"), icon: Trash2 })}
                {row("settings", { kind: "place", title: t("tree.settings"), icon: Settings })}
              </>
            }
          >
            {row("project", { kind: "project", title: "Acta", open: true, onPath: true, ...add })}
            {row("inbox", { kind: "place", title: t("tree.inbox"), icon: Inbox, depth: 1, trailing: 3 })}
            {row("knowledge", { kind: "place", title: t("tree.knowledge"), icon: Library, depth: 1, trailing: unread })}
            <TreeRow kind="topic" title="Naming" status="draft" depth={1} gap="places" onOpen={nothing} />
            {row("core", { kind: "epic", title: "Core UI", open: true, depth: 1, ...add })}
            {topic("tree", "Sidebar tree", "active")}
            {topic("palette-topic", "Command palette", "planned", unread)}
            {row("closed-1", { kind: "ghost", title: t("tree.closed", { n: 1 }), open: false, depth: 2 })}
            {row("terminal", { kind: "epic", title: "Terminal", open: true, depth: 1, onPath: true, ...add })}
            {topic("topic", "Embed the terminal bound to the project", "active", <Icon of={Bot} />)}
            {topic("scrollback", "Terminal scrollback", "blocked")}
            {topic("links", "Links in terminal output", "planned")}
            {row("closed-2", { kind: "ghost", title: t("tree.closed", { n: 3 }), open: false, depth: 2 })}
            {row("storage", { kind: "epic", title: "Storage", open: false, depth: 1, ...add })}
            <TreeRow
              kind="project"
              title="Atlas"
              open={false}
              gap="project"
              onOpen={nothing}
              onToggle={nothing}
              {...add}
            />
            {row("field", { kind: "project", title: "Field notes", open: false, trailing: unread, ...add })}
          </Sidebar>
        )
      }
      status={
        <StatusBar end={<StatusItem>Acta 0.8.0</StatusItem>}>
          <StatusItem icon={Folder} onClick={nothing}>
            acta
          </StatusItem>
          <StatusItem icon={Bot} tone="accent" onClick={nothing}>
            {`Claude Code: ${t("sessions.working", { n: 1 })}`}
          </StatusItem>
        </StatusBar>
      }
    >
      {children}
    </Shell>
  );
}
