/** The glyph of each kind of record where several are listed together. */
import {
  CircleDot,
  CircleQuestionMark,
  FileText,
  Folder,
  FolderOpen,
  Import,
  KeyRound,
  Layers,
  type LucideIcon,
  MessageSquare,
  MessagesSquare,
  Paperclip,
  StickyNote,
  UserRound,
} from "lucide-react";
import type { TrashRef } from "../../core/model.ts";

export const RECORD_ICONS: Record<TrashRef["kind"], LucideIcon> = {
  project: Folder,
  epic: Layers,
  topic: CircleDot,
  entry: MessageSquare,
  note: StickyNote,
  kb: FileText,
  folder: FolderOpen,
  question: CircleQuestionMark,
  contact: UserRound,
  attachment: Paperclip,
  transcript: MessagesSquare,
  vaultEntry: KeyRound,
  import: Import,
};
