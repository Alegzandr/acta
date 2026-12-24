import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Icon, tip } from "../components/controls";
import { type MenuOpener, openMenuAt } from "../components/page";

type FolderRowProps = {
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
  const { icon, name, path, active, activeLabel, missing, state, actions, children, onActive, onMenu } = props;
  return (
    <div className="a-folder" data-missing={missing || undefined}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the same menu as its button */}
      <div className="a-folder-row" onContextMenu={(e) => openMenuAt(e, onMenu)}>
        <button
          type="button"
          className="a-folder-mark"
          aria-pressed={active}
          aria-label={`${activeLabel}: ${name}`}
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
