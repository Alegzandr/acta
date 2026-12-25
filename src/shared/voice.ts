/** Dictation (ADR 0014): what the page, the app's process and the engine's process share. */

export const MODELS = ["tiny", "base", "small", "large-turbo"] as const;
export type ModelId = (typeof MODELS)[number];
export const MODEL_NAMES: Record<ModelId, string> = {
  tiny: "Tiny",
  base: "Base",
  small: "Small",
  "large-turbo": "Large turbo",
};
export const MODEL_BYTES: Record<ModelId, number> = {
  tiny: 32_152_673,
  base: 59_707_625,
  small: 190_085_487,
  "large-turbo": 574_041_195,
};
/** A model is downloaded only if this is still free afterwards. */
export const FREE_SPACE_MARGIN = 1_000_000_000;

export const SPOKEN = ["detect", "en", "fr"] as const;
export type Spoken = (typeof SPOKEN)[number];

export interface VoicePreferences {
  /** Null until the first use asked. */
  engine: "whisper" | "off" | null;
  model: ModelId | null;
  language: Spoken;
  gpu: boolean;
}

export const VOICE_DEFAULTS: VoicePreferences = { engine: null, model: null, language: "detect", gpu: true };

export type Recommendation = { model: ModelId; by: "cpu" | "gpu" } | { model: null; by?: never };

export type DownloadFailure = "offline" | "mismatch" | "no_space" | "failed";

export interface VoiceState {
  models: Record<ModelId, "missing" | "ready" | "damaged">;
  /** Null until the computer was looked at. */
  recommendation: Recommendation | null;
  /** Whisper can use this computer's graphics. */
  gpu: boolean;
  /** Bytes. */
  memory: number;
  free: number | null;
  /** Where the models are. */
  folder: string;
  /** `done` is null while the file is checked. */
  download: { model: ModelId; done: number | null } | null;
  failed: { model: ModelId; why: DownloadFailure } | null;
  /** The chosen input device; null: the system's. Its id is a name of the system's, kept in the database. */
  microphone: string | null;
}

/** `model`: its file is missing or damaged. `engine`: its process is gone. `failed`: this phrase alone. */
export type EngineFailure = "model" | "engine" | "failed";
export type Heard = { text: string; slow: boolean } | { error: EngineFailure };

export interface VoiceBridge {
  /** Looks at the models again and, with `computer`, at what suits it: a process is started for that, once. */
  state(computer: boolean): Promise<VoiceState>;
  onState(listener: (state: VoiceState) => void): () => void;
  /** Just after a click: the only time Acta downloads a model. */
  download(model: ModelId): Promise<void>;
  cancelDownload(): Promise<void>;
  /** False while a take runs. */
  deleteModel(model: ModelId): Promise<boolean>;
  setMicrophone(id: string | null): Promise<void>;
  /** Whether the system lets Acta use the microphone; macOS asks the user here. */
  allowed(): Promise<boolean>;
  /** Starts the engine for a take, so that it is ready for the first phrase. Null: it is. */
  begin(take: number): Promise<EngineFailure | null>;
  /** 16 kHz samples. Phrases are heard in the order they were sent. */
  phrase(take: number, samples: Float32Array): Promise<Heard>;
  /** Nothing more is wanted from this take. */
  end(take: number): void;
  /** The system's page for its microphone permission. */
  openPrivacy(): Promise<void>;
  showModels(): Promise<void>;
}
