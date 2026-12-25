/** Dictation in the app's process: the models on disk, the engine, and who may use the microphone. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { shell, systemPreferences, utilityProcess } from "electron";
import {
  checkModel,
  DownloadError,
  type DownloadRequest,
  deleteModel,
  download,
  freeSpace,
} from "../../core/voice/download.ts";
import { decodeThreads, type Gpu, type Machine, recommend } from "../../core/voice/hardware.ts";
import { MODEL_FILES, MODELS_URL } from "../../core/voice/models.ts";
import { type EngineFailure, type Heard, MODELS, type ModelId, type VoiceState } from "../../shared/voice.ts";
import type { Register } from "../ipc.ts";
import { errorKind, log } from "../log.ts";
import type { PreferencesFile } from "../preferences.ts";
import { Engine, type Spawn } from "./engine.ts";
import { gpuLibrary } from "./whisper.ts";
import type { Reply } from "./worker.ts";

const PROGRESS_MS = 200;
/** A little over the longest phrase. */
const LONGEST = 26 * 16_000;

export interface VoiceOptions {
  preferences: PreferencesFile;
  /** Where the models go. */
  dir: string;
  /** Where whisper.cpp is. */
  library: string;
  nativeDir: string | null;
  fetch: DownloadRequest["fetch"];
  changed(state: VoiceState): void;
  /** Kept in the database: the system's id of a device. */
  microphone: { get(): string | null; set(id: string | null): void };
  /** Only when run from the sources: a model of any kind, and where to download from. */
  dev?: { model?: string | undefined; url?: string | undefined };
}

const spawn: Spawn = ({ reply, exit }) => {
  const child = utilityProcess.fork(path.join(__dirname, "voice.cjs"), [], {
    serviceName: "Acta Dictation",
    stdio: "ignore",
  });
  child.on("message", (message: Reply) => reply(message));
  child.once("exit", exit);
  return { post: (request) => child.postMessage(request), end: () => void child.kill() };
};

export class VoiceDesk {
  readonly #options: VoiceOptions;
  readonly #engine: Engine;
  #machine: Promise<Machine> | null = null;
  #looked: Machine | null = null;
  #models: VoiceState["models"] = { tiny: "missing", base: "missing", small: "missing", "large-turbo": "missing" };
  #free: number | null = null;
  #download: { model: ModelId; done: number | null; cancel: AbortController } | null = null;
  #failed: VoiceState["failed"] = null;
  #take: number | null = null;
  /** What the last take found when it began: phrases may come before. */
  #begun: Promise<EngineFailure | null> = Promise.resolve(null);

  constructor(options: VoiceOptions) {
    this.#options = options;
    this.#engine = new Engine({ spawn, nativeDir: options.nativeDir });
  }

  /** Dictation is on: the page may ask for the microphone. */
  get on(): boolean {
    return this.#options.preferences.value.voice.engine === "whisper";
  }

  #state(): VoiceState {
    const machine = this.#looked;
    return {
      models: this.#models,
      recommendation: machine && recommend(machine),
      gpu: machine !== null && machine.gpu !== null,
      memory: os.totalmem(),
      free: this.#free,
      folder: this.#options.dir,
      download: this.#download && { model: this.#download.model, done: this.#download.done },
      failed: this.#failed,
      microphone: this.#options.microphone.get(),
    };
  }

  #changed(): void {
    this.#options.changed(this.#state());
  }

  async state(computer: boolean): Promise<VoiceState> {
    await Promise.all([this.#lookAtModels(), computer ? this.#lookAtComputer() : null]);
    return this.#state();
  }

  async #lookAtModels(): Promise<void> {
    const { dir, dev, preferences } = this.#options;
    const states = await Promise.all(MODELS.map(async (id) => [id, await checkModel(dir, MODEL_FILES[id])] as const));
    this.#models = Object.fromEntries(states) as VoiceState["models"];
    const { model } = preferences.value.voice;
    if (dev?.model && model) this.#models[model] = "ready";
    // Before the first download the folder is not there: its disk is the data folder's.
    this.#free = await freeSpace(fs.existsSync(dir) ? dir : path.dirname(dir)).catch(() => null);
  }

  #lookAtComputer(): Promise<Machine> {
    this.#machine ??= this.#engine.probe(this.#options.library).then((probe) => {
      const metal = process.platform === "darwin" && process.arch === "arm64";
      const gpu: Gpu = metal ? "metal" : probe && probe.card > 0 ? { memory: probe.card } : null;
      const physicalCores = probe?.cores ?? Math.ceil(os.cpus().length / 2);
      this.#looked = { memory: os.totalmem(), physicalCores, gpu };
      return this.#looked;
    });
    return this.#machine;
  }

  async download(model: ModelId): Promise<void> {
    if (this.#take !== null && this.#options.preferences.value.voice.model === model) return;
    const there = !this.#download && (await checkModel(this.#options.dir, MODEL_FILES[model])) === "ready";
    if (there || this.#download) return;
    const cancel = new AbortController();
    const running = { model, done: 0 as number | null, cancel };
    this.#download = running;
    this.#failed = null;
    this.#changed();
    log(`voice: ${model} is downloading`);
    let said = 0;
    try {
      await download({
        url: `${this.#options.dev?.url ?? MODELS_URL}${MODEL_FILES[model].file}`,
        expected: MODEL_FILES[model],
        dir: this.#options.dir,
        fetch: this.#options.fetch,
        freeSpace,
        signal: cancel.signal,
        progress: (done) => {
          running.done = done;
          if (done !== null && Date.now() - said < PROGRESS_MS) return;
          said = Date.now();
          this.#changed();
        },
      });
      log(`voice: ${model} is there`);
    } catch (error) {
      const why = error instanceof DownloadError ? error.why : "failed";
      log(`voice: ${model} did not download (${why})`);
      if (why !== "cancelled") this.#failed = { model, why };
    }
    this.#download = null;
    await this.#lookAtModels();
    this.#changed();
  }

  cancelDownload(): void {
    this.#download?.cancel.abort();
  }

  async deleteModel(model: ModelId): Promise<boolean> {
    if (this.#take !== null || this.#download?.model === model) return false;
    this.#engine.stop();
    const deleted = await deleteModel(this.#options.dir, MODEL_FILES[model]).then(
      () => true,
      (error) => {
        log(`voice: ${model} is not deleted (${errorKind(error)})`);
        return false;
      },
    );
    await this.#lookAtModels();
    this.#changed();
    return deleted;
  }

  setMicrophone(id: string | null): void {
    this.#options.microphone.set(id);
    this.#changed();
  }

  begin(take: number): Promise<EngineFailure | null> {
    this.#begun = this.#begin(take);
    return this.#begun;
  }

  async #begin(take: number): Promise<EngineFailure | null> {
    const { model, gpu } = this.#options.preferences.value.voice;
    const { dir, dev, library } = this.#options;
    if (!this.on || !model) return "model";
    this.#take = take;
    if (!dev?.model && (await checkModel(dir, MODEL_FILES[model])) !== "ready") {
      if (this.#take === take) this.#take = null;
      await this.#lookAtModels();
      this.#changed();
      return "model";
    }
    const { physicalCores } = await this.#lookAtComputer();
    const card = process.platform === "darwin" ? process.arch === "arm64" : gpuLibrary(library) !== null;
    const failed = await this.#engine.load({
      dir: library,
      model: dev?.model || path.join(dir, MODEL_FILES[model].file),
      threads: decodeThreads(physicalCores),
      gpu: gpu && card && this.#looked?.gpu !== null,
    });
    if (failed) log(`voice: the engine did not start (${failed})`);
    return failed;
  }

  async phrase(take: number, samples: Float32Array): Promise<Heard> {
    const failed = await this.#begun;
    if (failed || this.#take !== take) {
      samples.fill(0);
      return failed ? { error: failed } : { text: "", slow: false };
    }
    const heard = await this.#engine.hear(take, this.#options.preferences.value.voice.language, samples);
    if ("error" in heard) log(`voice: a phrase was not written (${heard.error})`);
    return heard;
  }

  end(take: number): void {
    if (this.#take === take) this.#take = null;
    this.#engine.end(take);
  }

  /** The page that was dictated in is gone. */
  leave(): void {
    if (this.#take !== null) this.end(this.#take);
  }

  dispose(): void {
    this.#engine.stop();
  }
}

/** macOS asks the user the first time, and never again after a no. */
const allowed = async () =>
  process.platform !== "darwin" || (await systemPreferences.askForMediaAccess("microphone").catch(() => false));

const PRIVACY: Partial<Record<NodeJS.Platform, string>> = {
  win32: "ms-settings:privacy-microphone",
  darwin: "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone",
};

/** What the page sends is checked here. */
export function handleVoice(desk: VoiceDesk, dir: string, handle: Register, on: Register, asked: () => boolean): void {
  const isModel = (value: unknown): value is ModelId => MODELS.includes(value as ModelId);
  const isTake = (value: unknown): value is number => Number.isSafeInteger(value);
  handle("voice.state", (computer) => desk.state(computer === true));
  handle("voice.download", (model) => asked() && isModel(model) && void desk.download(model));
  handle("voice.cancelDownload", () => desk.cancelDownload());
  handle("voice.deleteModel", (model) => asked() && isModel(model) && desk.deleteModel(model));
  handle("voice.setMicrophone", (id) => {
    if (id === null || (typeof id === "string" && id.length <= 200)) desk.setMicrophone(id);
  });
  handle("voice.allowed", () => desk.on && allowed());
  handle("voice.begin", (take) => (isTake(take) ? desk.begin(take) : "engine"));
  handle("voice.phrase", (take, samples) =>
    isTake(take) && samples instanceof Float32Array && samples.length <= LONGEST
      ? desk.phrase(take, samples)
      : { error: "failed" },
  );
  on("voice.end", (take) => isTake(take) && desk.end(take));
  handle("voice.openPrivacy", async () => {
    const page = PRIVACY[process.platform];
    if (asked() && page) await shell.openExternal(page);
  });
  handle("voice.showModels", () => {
    if (asked()) shell.showItemInFolder(dir);
  });
}
