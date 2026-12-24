/**
 * The engine's process (ADR 0014, 5): what is said and what is made of it stay
 * in its memory and in Acta's. A model or a graphics driver that fails takes
 * this process down, not the app.
 */
import { loadNative, setNativeDir } from "../../core/native.ts";
import type { EngineFailure, Spoken } from "../../shared/voice.ts";
import { physicalCores } from "./machine.ts";
import { cardMemory, Whisper, type WhisperOptions } from "./whisper.ts";

export type Request =
  /** Paths come this way: arguments of a process can be read by others. */
  | { kind: "probe"; nativeDir: string | null; dir: string }
  | { kind: "load"; nativeDir: string | null; options: WhisperOptions }
  | { kind: "hear"; take: number; language: Spoken; samples: Float32Array }
  | { kind: "end" };
export type Probe = { cores: number; card: number };
/** One for each request but `end`, in their order. */
export type Reply = { ok: Probe | string | null } | { error: EngineFailure };

/** A crash leaves no image of the memory behind. */
function harden(): void {
  const koffi = loadNative<typeof import("koffi")>("koffi");
  if (process.platform === "win32") {
    const NO_HEAP = 1;
    koffi.load("kernel32.dll").func("int32 WerSetFlags(uint32 flags)")(NO_HEAP);
    return;
  }
  const libc = koffi.load(process.platform === "darwin" ? "/usr/lib/libSystem.B.dylib" : "libc.so.6");
  const CORE = 4;
  libc.func("int setrlimit(int what, const uint64 *limits)")(CORE, [0, 0]);
  const DUMPABLE = 4;
  if (process.platform === "linux") libc.func("int prctl(int option, ulong value, ...)")(DUMPABLE, 0);
}

let whisper: Whisper | null = null;
let current: number | null = null;

function answer(request: Request): Probe | string | null {
  switch (request.kind) {
    case "probe":
      return { cores: physicalCores(), card: cardMemory(request.dir) };
    case "load":
      whisper = new Whisper(request.options);
      return null;
    case "end":
      whisper?.end();
      current = null;
      return null;
    case "hear": {
      const { take, language, samples } = request;
      if (!whisper) throw new Error("model");
      if (take !== current) whisper.start(language);
      current = take;
      try {
        return whisper.hear(samples);
      } finally {
        samples.fill(0);
      }
    }
  }
}

let hardened = false;
process.parentPort.on("message", ({ data }: { data: Request }) => {
  let reply: Reply;
  try {
    if ("nativeDir" in data && data.nativeDir) setNativeDir(data.nativeDir);
    if (!hardened) harden();
    hardened = true;
    reply = { ok: answer(data) };
  } catch (error) {
    const { message } = error as Error;
    // The rest is a library that does not load.
    reply = { error: message === "failed" || message === "model" ? message : "engine" };
  }
  if (data.kind !== "end") process.parentPort.postMessage(reply);
});
