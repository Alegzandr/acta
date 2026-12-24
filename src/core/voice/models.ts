/** The speech models (ADR 0014, 4), pinned by size and SHA-256. */
import path from "node:path";
import { MODEL_BYTES, type ModelId } from "../../shared/voice.ts";

export interface PinnedFile {
  file: string;
  size: number;
  sha256: string;
}

const pinned = (model: ModelId, file: string, sha256: string): PinnedFile => ({
  file,
  size: MODEL_BYTES[model],
  sha256,
});

export const MODEL_FILES: Record<ModelId, PinnedFile> = {
  tiny: pinned("tiny", "ggml-tiny-q5_1.bin", "818710568da3ca15689e31a743197b520007872ff9576237bda97bd1b469c3d7"),
  base: pinned("base", "ggml-base-q5_1.bin", "422f1ae452ade6f30a004d7e5c6a43195e4433bc370bf23fac9cc591f01a8898"),
  small: pinned("small", "ggml-small-q5_1.bin", "ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb"),
  "large-turbo": pinned(
    "large-turbo",
    "ggml-large-v3-turbo-q5_0.bin",
    "394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2",
  ),
};

export const MODELS_URL = "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/";
/** In the data folder. */
export const MODELS_DIR = "models";
export const modelsDir = (dataDir: string) => path.join(dataDir, MODELS_DIR);
