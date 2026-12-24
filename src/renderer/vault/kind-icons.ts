import { Database, FileBadge, FileLock, KeyRound, LogIn, type LucideIcon, Server, Variable } from "lucide-react";
import type { VaultKind } from "../../core/vault/model.ts";

export const KIND_ICONS: Record<VaultKind, LucideIcon> = {
  login: LogIn,
  api_token: KeyRound,
  server: Server,
  database: Database,
  env: Variable,
  certificate: FileBadge,
  secret_note: FileLock,
};
