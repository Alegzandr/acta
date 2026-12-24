/**
 * Windows: how many programs hold a file open, from its Restart Manager. The
 * file itself is never opened. Other systems do not lock files: a copy
 * waits there for the user, or for Acta to quit.
 */
import path from "node:path";
import { loadNative } from "../core/native.ts";

/** They open every file for a moment. */
const PASSING = new Set(["msmpeng.exe", "searchprotocolhost.exe", "searchindexer.exe"]);
const MORE_DATA = 234;
const QUERY_LIMITED = 0x1000;
/** `RM_PROCESS_INFO`, which starts with the process's number. */
const PROCESS_BYTES = 668;
const PATH_CHARS = 1024;

type Holders = (file: string) => Promise<number | null>;

function windowsHolders(): Holders {
  const koffi = loadNative<typeof import("koffi")>("koffi");
  const manager = koffi.load("rstrtmgr.dll");
  const kernel = koffi.load("kernel32.dll");
  const start = manager.func("uint32 RmStartSession(_Out_ uint32 *session, uint32 flags, void *key)");
  const register = manager.func(
    "uint32 RmRegisterResources(uint32 session, uint32 files, str16 *names, uint32 apps, void *a, uint32 services, void *s)",
  );
  const list = manager.func(
    "uint32 RmGetList(uint32 session, _Out_ uint32 *needed, _Inout_ uint32 *count, void *found, _Out_ uint32 *reasons)",
  );
  const end = manager.func("uint32 RmEndSession(uint32 session)");
  const openProcess = kernel.func("void *OpenProcess(uint32 access, int32 inherit, uint32 id)");
  const imageName = kernel.func(
    "int32 QueryFullProcessImageNameW(void *process, uint32 flags, void *name, _Inout_ uint32 *length)",
  );
  const closeHandle = kernel.func("int32 CloseHandle(void *handle)");

  /** Off the main thread: Windows looks at every process. */
  const slowList = (...args: unknown[]) =>
    new Promise<number>((resolve, reject) => {
      list.async(...args, (error: Error | null, result: number) => (error ? reject(error) : resolve(result)));
    });

  const isPassing = (id: number): boolean => {
    const process = openProcess(QUERY_LIMITED, 0, id);
    if (!process) return false;
    try {
      const name = Buffer.alloc(PATH_CHARS * 2);
      const length: [number] = [PATH_CHARS];
      if (!imageName(process, 0, name, length)) return false;
      return PASSING.has(path.win32.basename(name.toString("utf16le", 0, length[0] * 2)).toLowerCase());
    } finally {
      closeHandle(process);
    }
  };

  return async (file) => {
    const session: [number] = [0];
    if (start(session, 0, Buffer.alloc(66)) !== 0) return null;
    try {
      if (register(session[0], 1, [file], 0, null, 0, null) !== 0) return null;
      let found = Buffer.alloc(PROCESS_BYTES * 4);
      for (let tries = 0; tries < 5; tries++) {
        const needed: [number] = [0];
        const count: [number] = [found.length / PROCESS_BYTES];
        const result = await slowList(session[0], needed, count, found, [0]);
        if (result === MORE_DATA) {
          found = Buffer.alloc(PROCESS_BYTES * needed[0]);
          continue;
        }
        if (result !== 0) return null;
        let holding = 0;
        for (let i = 0; i < count[0]; i++) if (!isPassing(found.readUInt32LE(i * PROCESS_BYTES))) holding++;
        return holding;
      }
      return null;
    } finally {
      end(session[0]);
    }
  };
}

let ask: Holders | null = null;
export const holders: Holders = async (file) => {
  if (process.platform !== "win32") return null;
  try {
    ask ??= windowsHolders();
    return await ask(file);
  } catch {
    return null;
  }
};
