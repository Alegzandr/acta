/**
 * What the page may ask of the vault, by name. Its arguments are checked
 * here. What was typed becomes a Buffer at once and is wiped after its use;
 * the string it came in cannot be, and goes with the next collection.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { type BrowserWindow, dialog, shell } from "electron";
import { ActaError, invalid } from "../../core/error.ts";
import type { Store } from "../../core/store/store.ts";
import { generatePassword } from "../../core/vault/generator.ts";
import type { GeneratorOptions } from "../../core/vault/generator-options.ts";
import { isSecretField, SECRET_MAX_BYTES, type SecretField } from "../../core/vault/model.ts";
import {
  checkRecoveryInput,
  readRecoveryKey,
  recoveryFile,
  recoveryWords,
  wordsOfFile,
} from "../../core/vault/recovery.ts";
import type { Opener } from "../../core/vault/unlocked.ts";
import { deleteForeign } from "../../core/vault/unlocked.ts";
import type { Translate } from "../../shared/i18n/index.ts";
import { dateText } from "../../shared/i18n/time.ts";
import type { Preferences } from "../../shared/preferences.ts";
import { type HelloRefusal, VAULT_ANSWERS, type VaultAnswer } from "../../shared/vault.ts";
import { writeReplacing } from "../save-as.ts";
import type { VaultBroker } from "./broker.ts";
import type { VaultFiles } from "./files.ts";
import { PRINTS, printPage, recoveryPage } from "./print.ts";
import type { VaultSession } from "./session.ts";

/** More than any saved recovery key holds. */
const RECOVERY_FILE_MAX = 64 * 1024;

export interface ActionParts {
  session: VaultSession;
  store: Store;
  window: BrowserWindow;
  preferences: () => Preferences;
  t: () => Translate;
  onWrite: () => void;
  files: VaultFiles;
  broker: VaultBroker;
  /** The user just pressed a key or clicked. */
  byUser: () => boolean;
}

const number = (value: unknown): number => {
  if (!Number.isSafeInteger(value)) throw invalid("an id is a whole number");
  return value as number;
};
const text = (value: unknown): string => {
  if (typeof value !== "string" || value.length > SECRET_MAX_BYTES) throw invalid("not a text the vault takes");
  return value;
};
const secret = (value: unknown): Buffer => Buffer.from(text(value));
const field = (value: unknown): SecretField => {
  if (!isSecretField(value)) throw invalid("not a secret field");
  return value;
};

/** What was typed for a way in: a recovery key is 24 words. */
function opener(by: unknown, typed: unknown): Opener {
  if (by === "password") return { by, secret: secret(typed) };
  if (by !== "recovery") throw invalid("not a way to open the vault");
  const key = readRecoveryKey(text(typed));
  if (!key) throw invalid("these words are not a recovery key");
  return { by, secret: key };
}

/** A key that Windows Hello signs with but that does not open the vault is one it no longer has. */
const noKey = (error: unknown): HelloRefusal => {
  if (error instanceof ActaError && (error.code === "wrong_hello" || error.code === "no_hello")) return "no_key";
  throw error;
};

export function vaultActions({ session, store, window, preferences, t, onWrite, files, broker, byUser }: ActionParts) {
  return {
    state: (_: null) => session.state,
    /** An entry was opened or chosen. */
    touch: (_: null) => session.touch(),
    lock: (_: null) => session.lock(),
    /** What the agents ask, and what they may do without asking. */
    asks: (_: null) => broker.state,
    /** The person's answer, from the bar it is under. */
    answer: (a: { id: number; answer: VaultAnswer }) =>
      byUser() && VAULT_ANSWERS.includes(a.answer) && broker.answer(number(a.id), a.answer),
    dismiss: (a: { id: number }) => broker.dismiss(number(a.id)),
    revoke: (a: { id: number }) => broker.revoke(number(a.id)),
    /** The dialog was closed: nothing it started goes on. */
    cancel(_: null): void {
      files.drop();
      session.cancel();
    },
    importSeen: (_: null) => session.importSeen(),

    // ---- ways in ----
    /** False when the wait was given up. */
    unlock: (a: { by: "password" | "recovery"; secret: string }) => session.unlock(opener(a.by, a.secret)),
    unlockWithHello: (_: null) => session.unlockWithHello().catch(noKey),
    helloSupported: (_: null) => session.helloSupported(),
    openSignInOptions: (_: null) => shell.openExternal("ms-settings:signinoptions"),
    createWithPassword: (a: { password: string }) => session.createWithPassword(secret(a.password)),
    createWithHello: (_: null) => session.createWithHello(),
    setPassword: (a: { password: string }) => session.setPassword(secret(a.password)),
    changePassword: (a: { current: string; next: string }) => session.changePassword(secret(a.current), secret(a.next)),
    setUpHello: (_: null) => session.setUpHello(),

    // ---- the recovery key ----
    /** Makes one and returns its words: the one time they are shown. */
    showRecovery: (_: null) => session.showRecovery(),
    keepRecovery: (_: null) => session.keepRecovery(),
    checkRecovery: (a: { text: string }) => checkRecoveryInput(text(a.text)),
    /** The name of the file it was saved as, or null when the person changed their mind. */
    async saveRecovery(_: null): Promise<{ file: string } | { failed: string } | null> {
      const heading = t()("vault.recovery.file_name");
      const { filePath } = await dialog.showSaveDialog(window, { defaultPath: `${heading}.txt` });
      if (!filePath) return null;
      const body = recoveryFile(session.recoveryOnScreen, heading, dateText(preferences().language, new Date()));
      try {
        await writeReplacing(filePath, [body], 0o600);
        return { file: path.basename(filePath) };
      } catch (error) {
        return { failed: (error as NodeJS.ErrnoException).code ?? "" };
      } finally {
        body.fill(0);
      }
    },
    /** Null when the person changed their mind, or where Acta does not print. */
    async printRecovery(_: null): Promise<"printed" | "failed" | null> {
      if (!PRINTS) return null;
      const say = t();
      const page = recoveryPage(recoveryWords(session.recoveryOnScreen), {
        heading: say("vault.recovery.file_name"),
        date: dateText(preferences().language, new Date()),
        hint: say("vault.recovery.hint"),
      });
      const printed = await printPage(page);
      return printed === "cancelled" ? null : printed;
    },
    /** The words of a saved file, for the field they would be typed in. */
    async openRecovery(_: null): Promise<{ words: string } | "invalid" | null> {
      const { filePaths } = await dialog.showOpenDialog(window, { properties: ["openFile"] });
      if (!filePaths[0]) return null;
      try {
        if ((await fs.stat(filePaths[0])).size > RECOVERY_FILE_MAX) return "invalid";
        const bytes = await fs.readFile(filePaths[0]);
        const words = wordsOfFile(bytes.toString());
        bytes.fill(0);
        return words === null ? "invalid" : { words };
      } catch {
        return "invalid";
      }
    },

    // ---- values ----
    reveal: (a: { id: number; field: SecretField; again?: boolean }) =>
      session.reveal(number(a.id), field(a.field), a.again === true),
    copy: (a: { id: number; field: SecretField }) => session.copy(number(a.id), field(a.field)),
    /** An empty value clears it. */
    setSecret: (a: { id: number; field: SecretField; value: string }) =>
      session.setSecret(number(a.id), field(a.field), secret(a.value)),
    addSecretField: (a: { id: number; name: string; value: string }) =>
      session.addSecretField(number(a.id), text(a.name), secret(a.value)),
    makeReadable: (a: { id: number; uuid: string }) => session.makeReadable(number(a.id), text(a.uuid)),
    makeSecret: (a: { id: number; uuid: string }) => session.makeSecret(number(a.id), text(a.uuid)),
    generate: (a: GeneratorOptions) => generatePassword(a),
    readEnv: (a: { id: number }) => session.readEnv(number(a.id)),
    addEnv: (_: null) => session.addEnv(),

    // ---- files: null when the person changed their mind ----
    chooseFile: (a: { id: number }) => files.choose(number(a.id)),
    openFile: (a: { password: string }) => files.unlock(secret(a.password)),
    saveFile: (a: { id: number }) => files.saveAs(number(a.id)),
    /** A file that was taken in, to the system's trash. */
    trashSource: (a: { token: number }) => files.trashSource(number(a.token)),
    chooseKey: (a: { id: number }) => files.chooseKey(number(a.id)),
    pasteKey: (a: { id: number }) => session.pasteKey(number(a.id)),
    importEnv: (a: { id: number }) => files.importEnv(number(a.id)),

    // ---- the export of another password manager ----
    readExport: (_: null) => files.readExport(),
    importExport: (a: { projectId: number | null }) =>
      files.importExport({ projectId: a.projectId === null ? null : number(a.projectId), epicId: null }),

    // ---- entries that came with a backup ----
    /** How many entries still hold a value the key does not open. */
    openForeign(a: { keyId: string; by: "password" | "recovery" | "passphrase"; secret: string }): Promise<number> {
      const { by, secret: typed } =
        a.by === "passphrase" ? { by: a.by, secret: secret(a.secret) } : opener(a.by, a.secret);
      return session.openForeign(text(a.keyId), by as typeof a.by, typed);
    },
    deleteForeign(a: { keyId: string }): number {
      const erased = deleteForeign(store, text(a.keyId));
      onWrite();
      return erased;
    },
  };
}

export type VaultApi = ReturnType<typeof vaultActions>;
export type VaultActionName = keyof VaultApi;
