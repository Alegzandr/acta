/**
 * A secret on the clipboard (components-vault.md 5, Copy): on Windows it is
 * marked so that the system keeps it out of the clipboard history and of the
 * cloud clipboard, and is told from a later copy by the clipboard's counter,
 * never by reading it back. Elsewhere there is neither: the text is compared.
 */
import { clipboard } from "electron";
import { loadNative } from "../../core/native.ts";

/** Whether the clipboard still holds what was put there, and how to take it away: false while another program holds it. */
export interface Mark {
  holds(): Promise<boolean>;
  clear(): Promise<boolean>;
}

export interface SecretClipboard {
  /** Null when another program holds the clipboard. */
  put(text: Buffer): Promise<Mark | null>;
  /** The text there, for "Paste .env", and what empties it. */
  take(): Promise<{ text: string; mark: Mark }>;
}

function textMark(text: string): Mark {
  const holds = async () => text !== "" && (await clipboard.readText()) === text;
  return {
    holds,
    async clear() {
      if (await holds()) clipboard.clear();
      return true;
    },
  };
}

const plain: SecretClipboard = {
  async put(text) {
    const string = text.toString();
    await clipboard.writeText(string);
    return textMark(string);
  },
  async take() {
    const text = await clipboard.readText();
    return { text, mark: textMark(text) };
  },
};

const CF_UNICODETEXT = 13;
const GMEM_MOVEABLE = 2;

function windows(): SecretClipboard {
  const koffi = loadNative<typeof import("koffi")>("koffi");
  const user32 = koffi.load("user32.dll");
  const kernel32 = koffi.load("kernel32.dll");
  const openClipboard = user32.func("bool OpenClipboard(void *owner)");
  const closeClipboard = user32.func("bool CloseClipboard()");
  const emptyClipboard = user32.func("bool EmptyClipboard()");
  const sequence = user32.func("uint32 GetClipboardSequenceNumber()");
  const setClipboardData = user32.func("void *SetClipboardData(uint32 format, void *block)");
  const registerFormat = user32.func("uint32 RegisterClipboardFormatW(str16 name)");
  const globalAlloc = kernel32.func("void *GlobalAlloc(uint32 flags, size_t bytes)");
  const globalLock = kernel32.func("void *GlobalLock(void *block)");
  const globalUnlock = kernel32.func("bool GlobalUnlock(void *block)");
  const globalFree = kernel32.func("void *GlobalFree(void *block)");
  const moveMemory = kernel32.func("void RtlMoveMemory(void *to, const void *from, size_t bytes)");
  const zeroMemory = kernel32.func("void RtlZeroMemory(void *at, size_t bytes)");

  /** A program that holds the clipboard lets go within moments. */
  async function open(): Promise<boolean> {
    for (let tries = 0; !openClipboard(null); tries++) {
      if (tries === 5) return false;
      await new Promise((done) => setTimeout(done, 20));
    }
    return true;
  }

  /** Gives the clipboard, open, a copy of `bytes`. */
  function set(format: number, bytes: Buffer): boolean {
    const block = globalAlloc(GMEM_MOVEABLE, bytes.length);
    if (!block) return false;
    const at = globalLock(block);
    if (at) {
      moveMemory(at, bytes, bytes.length);
      globalUnlock(block);
      // The system owns the block from here on.
      if (setClipboardData(format, block)) return true;
      const again = globalLock(block);
      if (again) {
        zeroMemory(again, bytes.length);
        globalUnlock(block);
      }
    }
    globalFree(block);
    return false;
  }

  const markOf = (number: number): Mark => ({
    holds: async () => sequence() === number,
    async clear() {
      if (sequence() !== number) return true;
      if (!(await open())) return false;
      // Again, now that nobody else can write to it.
      if (sequence() === number) emptyClipboard();
      closeClipboard();
      return true;
    },
  });

  return {
    async put(text) {
      if (!(await open())) return null;
      const string = Buffer.from(`${text.toString()}\0`, "utf16le");
      try {
        emptyClipboard();
        // What keeps it out of the history and the cloud goes first: without it, no copy.
        const no = Buffer.alloc(4);
        const kept = [
          "ExcludeClipboardContentFromMonitorProcessing",
          "CanIncludeInClipboardHistory",
          "CanUploadToCloudClipboard",
        ].every((name) => set(registerFormat(name), no));
        if (!kept || !set(CF_UNICODETEXT, string)) {
          emptyClipboard();
          return null;
        }
      } finally {
        closeClipboard();
        string.fill(0);
      }
      return markOf(sequence());
    },
    async take() {
      const mark = markOf(sequence());
      return { text: await clipboard.readText(), mark };
    },
  };
}

/** Loads the system's functions at the first use only. */
export function secretClipboard(): SecretClipboard {
  let chosen: SecretClipboard | null = null;
  const get = () => {
    chosen ??= process.platform === "win32" ? windows() : plain;
    return chosen;
  };
  return { put: (text) => get().put(text), take: () => get().take() };
}
