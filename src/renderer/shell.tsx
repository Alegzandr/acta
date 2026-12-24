import { ArrowLeft, ArrowRight, Inbox, PanelLeft, Settings } from "lucide-react";
import type { ReactNode } from "react";
import mark from "../../assets/icons/acta.png";
import type { ProjectTree, TopicSummary } from "../core/model.ts";
import { isOpen } from "../core/model.ts";
import type { Preferences } from "../shared/preferences.ts";
import { type Route, sameRoute } from "../shared/route.ts";
import { useApp } from "./context.ts";
import { useQuery } from "./data.ts";
import {
  Gutter,
  IconButton,
  Sheet,
  Shell as ShellFrame,
  Sidebar,
  StatusBar,
  StatusItem,
  Titlebar,
  TreeRow,
  type TreeRowProps,
} from "./design/index.ts";

interface Props {
  back: (() => void) | null;
  forward: (() => void) | null;
  children: ReactNode;
}

const nothing = () => {};

export function Shell({ back, forward, children }: Props) {
  const { info, preferences, setPreferences, t, go, route } = useApp();
  const mod = info.platform === "darwin" ? "⌘" : "Ctrl ";
  const { sidebarWidth, sidebarHidden } = preferences;
  return (
    <ShellFrame
      titlebar={
        <Titlebar
          mark={info.platform === "darwin" ? undefined : mark}
          navigation={
            <>
              <IconButton
                icon={PanelLeft}
                label={t("area.left")}
                keys={`${mod}B`}
                pressed={!sidebarHidden}
                onClick={() => setPreferences({ sidebarHidden: !sidebarHidden })}
              />
              <IconButton icon={ArrowLeft} label={t("cmd.back")} disabled={!back} onClick={() => back?.()} />
              <IconButton icon={ArrowRight} label={t("cmd.forward")} disabled={!forward} onClick={() => forward?.()} />
            </>
          }
          toggles={null}
          searchKeys={`${mod}K`}
          onSearch={nothing}
        />
      }
      sidebar={
        !sidebarHidden && (
          <>
            <Sidebar
              label={t("view.projects")}
              captureLabel={t("cmd.capture")}
              captureKeys={`${mod}N`}
              onCapture={nothing}
              width={sidebarWidth}
              pinned={
                <TreeRow
                  kind="place"
                  icon={Settings}
                  title={t("tree.settings")}
                  selected={route?.page === "settings"}
                  onOpen={() => go({ page: "settings" })}
                />
              }
            >
              <Tree />
            </Sidebar>
            <Gutter
              orientation="vertical"
              label={t("area.left")}
              onDrag={(delta) => setPreferences((p) => ({ sidebarWidth: p.sidebarWidth + delta }))}
              onReset={() => setPreferences({ sidebarWidth: 256 })}
            />
          </>
        )
      }
      status={<StatusBar end={<StatusItem>{`Acta ${info.version}`}</StatusItem>}>{null}</StatusBar>}
    >
      <div className="a-desk-column">
        <Sheet label={t("area.page")}>{children}</Sheet>
      </div>
    </ShellFrame>
  );
}

function Tree() {
  const { t, route, preferences, setPreferences, go } = useApp();
  const { data } = useQuery("records.trees", null);
  if (!data) return null;
  if (data.length === 0) return <p className="a-quiet">{t("tree.empty")}</p>;
  const toggle = (key: string) => setPreferences((p) => ({ folded: toggled(p, key) }));
  const row = (to: Route, props: Omit<TreeRowProps, "onOpen">) => (
    <TreeRow
      key={`${to.page}-${"id" in to ? to.id : ""}`}
      {...props}
      selected={sameRoute(to, route)}
      onOpen={() => go(to)}
    />
  );
  const topics = (list: TopicSummary[], depth: 1 | 2) =>
    list
      .filter(({ status }) => isOpen(status))
      .map(({ id, title, status }) =>
        row({ page: "topic", id }, { kind: "topic", title, status, statusLabel: t(`status.${status}`), depth }),
      );
  return data.flatMap(({ project, looseTopics, epics }: ProjectTree, i) => {
    const key = `P-${project.id}`;
    const open = !preferences.folded.includes(key);
    const gap = i > 0 ? "project" : undefined;
    const head = row(
      { page: "project", id: project.id },
      { kind: "project", title: project.title, open, gap, onToggle: () => toggle(key) },
    );
    if (!open) return [head];
    return [
      head,
      row(
        { page: "inbox", id: project.id },
        { kind: "place", title: t("tree.inbox"), icon: Inbox, depth: 1, trailing: project.inbox || undefined },
      ),
      ...topics(looseTopics, 1),
      ...epics.flatMap(({ epic, topics: inside }) => {
        const epicKey = `E-${epic.id}`;
        const unfolded = !preferences.folded.includes(epicKey);
        const epicRow = row(
          { page: "epic", id: epic.id },
          { kind: "epic", title: epic.title, open: unfolded, depth: 1, onToggle: () => toggle(epicKey) },
        );
        return unfolded ? [epicRow, ...topics(inside, 2)] : [epicRow];
      }),
    ];
  });
}

const toggled = ({ folded }: Preferences, key: string) =>
  folded.includes(key) ? folded.filter((k) => k !== key) : [...folded, key];
