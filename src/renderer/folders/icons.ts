import {
  BookOpen,
  Code,
  Database,
  FlaskConical,
  Folder as FolderClosed,
  FolderGit2,
  FolderOpen,
  FolderX,
  GitBranch,
  Globe,
  type LucideIcon,
  Package,
  Palette,
  Server,
  Smartphone,
} from "lucide-react";
import type { FolderDisk } from "../../core/folder-disk.ts";
import type { Folder, FolderIcon } from "../../core/model.ts";

export const ICONS: Record<FolderIcon, LucideIcon> = {
  "folder-open": FolderOpen,
  "folder-git-2": FolderGit2,
  "git-branch": GitBranch,
  code: Code,
  "book-open": BookOpen,
  package: Package,
  server: Server,
  globe: Globe,
  smartphone: Smartphone,
  database: Database,
  "flask-conical": FlaskConical,
  palette: Palette,
};

export const ICON_NAMES = {
  "folder-open": "folders.icon.folder",
  "folder-git-2": "folders.icon.repo",
  "git-branch": "folders.icon.worktree",
  code: "folders.icon.code",
  "book-open": "folders.icon.docs",
  package: "folders.icon.package",
  server: "folders.icon.server",
  globe: "folders.icon.web",
  smartphone: "folders.icon.mobile",
  database: "folders.icon.data",
  "flask-conical": "folders.icon.lab",
  palette: "folders.icon.design",
} as const satisfies Record<FolderIcon, string>;

/** What the disk says of a folder: a worktree, a repository, or neither. */
export const automaticIcon = (disk: Pick<FolderDisk, "git"> | undefined): LucideIcon =>
  disk?.git ? (disk.git.worktree ? GitBranch : FolderGit2) : FolderClosed;

export const folderIcon = ({ icon }: Pick<Folder, "icon">, disk: FolderDisk | undefined): LucideIcon =>
  disk?.missing ? FolderX : icon ? ICONS[icon] : automaticIcon(disk);
