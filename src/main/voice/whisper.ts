/**
 * whisper.cpp's own released library, called from the engine's process
 * (ADR 0014, amendment of 2026-12-24). Structures and names are those of its
 * `whisper.h` and `ggml-backend.h` at the version of scripts/whisper.mjs: a
 * new version means reading them again.
 */
import fs from "node:fs";
import path from "node:path";
import { loadNative } from "../../core/native.ts";
import type { Spoken } from "../../shared/voice.ts";

type Pointer = unknown;
type Koffi = typeof import("koffi");

/** Beside the library: the model that tells speech from noise. */
export const VAD_FILE = "ggml-silero-v6.2.0.bin";
/** In a folder of its own, or every start would load the graphics driver. */
const GPU_DIR = "gpu";

/** Those that others need come first: a loaded library is found by its name. */
const LIBRARIES: Partial<Record<NodeJS.Platform, readonly string[]>> = {
  win32: ["vcruntime140.dll", "vcruntime140_1.dll", "msvcp140.dll", "vcomp140.dll", "ggml-base.dll", "ggml.dll"],
  linux: ["libgomp.so.1", "libggml-base.so.0", "libggml.so.0"],
};
const WHISPER: Partial<Record<NodeJS.Platform, string>> = {
  win32: "whisper.dll",
  linux: "libwhisper.so.1",
  darwin: "libwhisper.dylib",
};
/** The graphics card's part, as ggml names it. */
export const gpuLibrary = (dir: string): string | null => {
  const name = { win32: "ggml-vulkan.dll", linux: "libggml-vulkan.so" }[process.platform as string];
  const file = name && path.join(dir, GPU_DIR, name);
  return file && fs.existsSync(file) ? file : null;
};

const loaded = new Map<string, ReturnType<typeof bind>>();
/** Once for the process: ggml's list of devices is made for good. */
function library(dir: string, gpu: boolean) {
  const library = loaded.get(dir) ?? bind(dir);
  loaded.set(dir, library);
  const card = gpu && !library.card ? gpuLibrary(dir) : null;
  if (card) {
    library.ggml.load(card);
    library.card = true;
  }
  return library;
}

function bind(dir: string) {
  const koffi = loadNative<Koffi>("koffi");
  const { platform } = process;
  const libraries: ReturnType<Koffi["load"]>[] = [];
  for (const name of [...(LIBRARIES[platform] ?? []), WHISPER[platform] ?? ""]) {
    const file = path.join(dir, name);
    // The C++ runtime is beside it in a package, the system's own elsewhere.
    if (/^(?:vc|msvc|libgomp)/.test(name) && !fs.existsSync(file)) continue;
    libraries.push(koffi.load(file));
  }
  const func = <F extends (...args: never[]) => unknown>(prototype: string): F => {
    for (const library of libraries.toReversed()) {
      try {
        return library.func(prototype) as unknown as F;
      } catch {
        // In the next one.
      }
    }
    throw new Error(`not in the library: ${prototype}`);
  };

  // What was heard is in some of its messages: none goes anywhere.
  const Log = koffi.proto("void WhisperLog(int level, const char *text, void *data)");
  const drop = koffi.register(() => {}, koffi.pointer(Log));
  func<(log: Pointer, data: null) => void>("void ggml_log_set(WhisperLog *log, void *data)")(drop, null);
  func<(log: Pointer, data: null) => void>("void whisper_log_set(WhisperLog *log, void *data)")(drop, null);

  const int = "int";
  const bool = "bool";
  const float = "float";
  const text = "const char *";
  const pointer = "void *";
  koffi.struct("WhisperContextParams", {
    use_gpu: bool,
    flash_attn: bool,
    gpu_device: int,
    dtw_token_timestamps: bool,
    dtw_aheads_preset: int,
    dtw_n_top: int,
    dtw_aheads: koffi.struct({ n_heads: "size_t", heads: pointer }),
    dtw_mem_size: "size_t",
  });
  const VadParams = koffi.struct("WhisperVadParams", {
    threshold: float,
    min_speech_duration_ms: int,
    min_silence_duration_ms: int,
    max_speech_duration_s: float,
    speech_pad_ms: int,
    samples_overlap: float,
  });
  koffi.struct("WhisperVadContextParams", { n_threads: int, use_gpu: bool, gpu_device: int });
  koffi.struct("WhisperFullParams", {
    strategy: int,
    ...{ n_threads: int, n_max_text_ctx: int, offset_ms: int, duration_ms: int },
    ...{ translate: bool, no_context: bool, no_timestamps: bool, single_segment: bool },
    ...{ print_special: bool, print_progress: bool, print_realtime: bool, print_timestamps: bool },
    ...{ token_timestamps: bool, thold_pt: float, thold_ptsum: float },
    ...{ max_len: int, split_on_word: bool, max_tokens: int, debug_mode: bool, audio_ctx: int, tdrz_enable: bool },
    ...{ suppress_regex: text, initial_prompt: text, carry_initial_prompt: bool },
    ...{ prompt_tokens: pointer, prompt_n_tokens: int },
    ...{ language: text, detect_language: bool, suppress_blank: bool, suppress_nst: bool },
    ...{ temperature: float, max_initial_ts: float, length_penalty: float },
    ...{ temperature_inc: float, entropy_thold: float, logprob_thold: float, no_speech_thold: float },
    greedy: koffi.struct({ best_of: int }),
    beam_search: koffi.struct({ beam_size: int, patience: float }),
    ...{ new_segment_callback: pointer, new_segment_data: pointer },
    ...{ progress_callback: pointer, progress_data: pointer },
    ...{ encoder_begin_callback: pointer, encoder_begin_data: pointer },
    ...{ abort_callback: pointer, abort_data: pointer },
    ...{ logits_filter_callback: pointer, logits_filter_data: pointer },
    ...{ grammar_rules: pointer, n_grammar_rules: "size_t", i_start_rule: "size_t", grammar_penalty: float },
    ...{ vad: bool, vad_model_path: text, vad_params: VadParams },
  });

  type Params = Record<string, unknown>;
  const ggml = {
    loadAll: func<(dir: string) => void>("void ggml_backend_load_all_from_path(const char *dir)"),
    load: func<(file: string) => Pointer>("void *ggml_backend_load(const char *file)"),
    devices: func<() => number>("size_t ggml_backend_dev_count()"),
    device: func<(i: number) => Pointer>("void *ggml_backend_dev_get(size_t i)"),
    deviceType: func<(device: Pointer) => number>("int ggml_backend_dev_type(void *device)"),
    deviceMemory: func<(device: Pointer, free: number[], total: number[]) => void>(
      "void ggml_backend_dev_memory(void *device, _Out_ size_t *free, _Out_ size_t *total)",
    ),
  };
  const whisper = {
    contextParams: func<() => Params>("WhisperContextParams whisper_context_default_params()"),
    init: func<(file: string, params: Params) => Pointer>(
      "void *whisper_init_from_file_with_params_no_state(const char *file, WhisperContextParams params)",
    ),
    free: func<(context: Pointer) => void>("void whisper_free(void *context)"),
    initState: func<(context: Pointer) => Pointer>("void *whisper_init_state(void *context)"),
    freeState: func<(state: Pointer) => void>("void whisper_free_state(void *state)"),
    fullParams: func<(strategy: number) => Params>("WhisperFullParams whisper_full_default_params(int strategy)"),
    full: func<(context: Pointer, state: Pointer, params: Params, samples: Float32Array, n: number) => number>(
      "int whisper_full_with_state(void *context, void *state, WhisperFullParams params, const float *samples, int n)",
    ),
    segments: func<(state: Pointer) => number>("int whisper_full_n_segments_from_state(void *state)"),
    // As bytes: a character may be cut between two segments.
    segmentText: func<(state: Pointer, i: number) => Pointer>(
      "const void *whisper_full_get_segment_text_from_state(void *state, int i)",
    ),
    toMel: func<(context: Pointer, state: Pointer, samples: Float32Array, n: number, threads: number) => number>(
      "int whisper_pcm_to_mel_with_state(void *context, void *state, const float *samples, int n, int threads)",
    ),
    detect: func<(context: Pointer, state: Pointer, offset: number, threads: number, odds: Float32Array) => number>(
      "int whisper_lang_auto_detect_with_state(void *context, void *state, int offset, int threads, float *odds)",
    ),
    languageId: func<(code: string) => number>("int whisper_lang_id(const char *code)"),
    languages: func<() => number>("int whisper_lang_max_id()"),
    vadParams: func<() => Params>("WhisperVadParams whisper_vad_default_params()"),
    vadContextParams: func<() => Params>("WhisperVadContextParams whisper_vad_default_context_params()"),
    vadInit: func<(file: string, params: Params) => Pointer>(
      "void *whisper_vad_init_from_file_with_params(const char *file, WhisperVadContextParams params)",
    ),
    vadFree: func<(vad: Pointer) => void>("void whisper_vad_free(void *vad)"),
    vadSegments: func<(vad: Pointer, params: Params, samples: Float32Array, n: number) => Pointer>(
      "void *whisper_vad_segments_from_samples(void *vad, WhisperVadParams params, const float *samples, int n)",
    ),
    vadCount: func<(segments: Pointer) => number>("int whisper_vad_segments_n_segments(void *segments)"),
    vadFreeSegments: func<(segments: Pointer) => void>("void whisper_vad_free_segments(void *segments)"),
  };
  const bytesOf = (at: Pointer): Buffer => {
    // `strlen` of the library's own text, copied out.
    const length = at ? koffi.decode(at, "char", -1).length : 0;
    return Buffer.from(at ? (koffi.decode(at, "uint8", length) as Uint8Array) : []);
  };
  ggml.loadAll(dir);
  return { ggml, whisper, bytesOf, card: false };
}

/** The memory of the best card that Whisper can use, in bytes. One that shares the system's is not one. */
export function cardMemory(dir: string): number {
  if (!gpuLibrary(dir)) return 0;
  const { ggml } = library(dir, true);
  const DISCRETE = 1;
  let best = 0;
  for (let i = 0; i < ggml.devices(); i++) {
    const device = ggml.device(i);
    if (ggml.deviceType(device) !== DISCRETE) continue;
    const total = [0];
    ggml.deviceMemory(device, [0], total);
    best = Math.max(best, Number(total[0]));
  }
  return best;
}

export interface WhisperOptions {
  dir: string;
  model: string;
  threads: number;
  gpu: boolean;
}

/** A loaded model. Everything here holds its process until it is done. */
export class Whisper {
  readonly #library: ReturnType<typeof bind>;
  readonly #threads: number;
  readonly #context: Pointer;
  readonly #vad: Pointer;
  /** Of one take: what was said before helps with what comes next. */
  #state: Pointer = null;
  #language: "en" | "fr" | null = null;

  constructor({ dir, model, threads, gpu }: WhisperOptions) {
    this.#library = library(dir, gpu);
    this.#threads = threads;
    const { whisper } = this.#library;
    this.#context = whisper.init(model, { ...whisper.contextParams(), use_gpu: gpu });
    const vad = { ...whisper.vadContextParams(), n_threads: 1, use_gpu: false };
    this.#vad = this.#context && whisper.vadInit(path.join(dir, VAD_FILE), vad);
    if (!this.#vad) {
      if (this.#context) whisper.free(this.#context);
      throw new Error("model");
    }
  }

  start(language: Spoken): void {
    this.end();
    this.#state = this.#library.whisper.initState(this.#context);
    if (!this.#state) throw new Error("model");
    this.#language = language === "detect" ? null : language;
  }

  end(): void {
    if (this.#state) this.#library.whisper.freeState(this.#state);
    this.#state = null;
  }

  hear(samples: Float32Array): string {
    const { whisper, bytesOf } = this.#library;
    // Without speech it would invent some.
    if (!this.#state || !this.#hasSpeech(samples)) return "";
    this.#language ??= this.#detect(samples);
    const params = {
      ...whisper.fullParams(0),
      ...{ n_threads: this.#threads, language: this.#language },
      ...{ no_context: false, no_timestamps: true, temperature_inc: 0, suppress_blank: true, greedy: { best_of: 1 } },
      ...{ print_special: false, print_progress: false, print_realtime: false, print_timestamps: false },
    };
    if (whisper.full(this.#context, this.#state, params, samples, samples.length) !== 0) throw new Error("failed");
    const parts = Array.from({ length: whisper.segments(this.#state) }, (_, i) =>
      bytesOf(whisper.segmentText(this.#state, i)),
    );
    return Buffer.concat(parts).toString("utf8").trim();
  }

  #hasSpeech(samples: Float32Array): boolean {
    const { whisper } = this.#library;
    const segments = whisper.vadSegments(this.#vad, whisper.vadParams(), samples, samples.length);
    if (!segments) throw new Error("failed");
    const count = whisper.vadCount(segments);
    whisper.vadFreeSegments(segments);
    return count > 0;
  }

  /** The likelier of the two languages Acta is in. */
  #detect(samples: Float32Array): "en" | "fr" {
    const { whisper } = this.#library;
    const odds = new Float32Array(whisper.languages() + 1);
    const heard = whisper.toMel(this.#context, this.#state, samples, samples.length, this.#threads);
    if (heard !== 0 || whisper.detect(this.#context, this.#state, 0, this.#threads, odds) < 0)
      throw new Error("failed");
    const of = (code: string) => odds[whisper.languageId(code)] ?? 0;
    return of("fr") > of("en") ? "fr" : "en";
  }

  close(): void {
    this.end();
    this.#library.whisper.vadFree(this.#vad);
    this.#library.whisper.free(this.#context);
  }
}
