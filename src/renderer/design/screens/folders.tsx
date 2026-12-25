import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Icon, tip } from "../components/controls";
import { type MenuOpener, openMenuAt } from "../components/page";
import { useStrings } from "../strings";

type FolderRowProps = {
  id: number;
  /** While a folder is dragged: the one that moves, or the one beside which it would land. */
  place?: "moving" | "before" | "after";
  /** Alt and the arrows. Absent on a folder that has no order here. */
  onMove?: (by: -1 | 1) => void;
  icon: LucideIcon;
  name: string;
  path: string;
  active: boolean;
  /** Said by the mark that makes it the active one. */
  activeLabel: string;
  missing?: boolean;
  /** Its branch and what is new there, or why it cannot be used. */
  state?: ReactNode;
  actions: ReactNode;
  /** Under it: a warning, its settings. */
  children?: ReactNode;
  onActive: () => void;
  onMenu: MenuOpener;
};

/** A working folder: the mark of the active one, its name and path, and the state of its repository. */
export function FolderRow(props: FolderRowProps) {
  const t = useStrings();
  const { id, place, onMove } = props;
  const { icon, name, path, active, activeLabel, missing, state, actions, children, onActive, onMenu } = props;
  return (
    <div className="a-folder" data-folder={id} data-place={place} data-missing={missing || undefined}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the same menu as its button, and the keys of its buttons */}
      <div
        className="a-folder-row"
        onContextMenu={(e) => openMenuAt(e, onMenu)}
        onKeyDown={(e) => {
          const by = e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0;
          if (!onMove || by === 0 || !e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
          e.preventDefault();
          onMove(by);
        }}
      >
        <button
          type="button"
          className="a-folder-mark"
          aria-pressed={active}
          aria-label={t("common.pair", { label: activeLabel, value: name })}
          {...tip(activeLabel)}
          onClick={onActive}
        />
        <Icon of={icon} />
        <div className="a-folder-text">
          <div className="a-folder-name">
            <span className="a-truncate">{name}</span>
            {active && <span className="a-folder-active">{activeLabel}</span>}
          </div>
          <div className="a-folder-path a-truncate" {...tip(path)}>
            {path}
          </div>
          {state && <div className="a-folder-state">{state}</div>}
        </div>
        <div className="a-folder-actions">{actions}</div>
      </div>
      {children && <div className="a-folder-under">{children}</div>}
    </div>
  );
}
