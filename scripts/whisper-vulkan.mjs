/**
 * Builds the part of whisper.cpp that uses the graphics card on Windows and Linux,
 * which its project does not release: from the source of the version we ship, beside
 * the rest in .cache/whisper/<channel>/gpu. Dictation works without it, more slowly.
 *
 *   node scripts/whisper-vulkan.mjs     needs git, CMake, a compiler and the Vulkan SDK (scripts/ci/vulkan-sdk.*)
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { root } from "./build.mjs";
import { VERSION, whisperDir } from "./whisper.mjs";

/** What the tag was when it was read: a tag can move. */
const COMMIT = "306c88f4d1286aec1bf96e544632897886af5501";
const LIBRARY = { win32: "bin/Release/ggml-vulkan.dll", linux: "bin/libggml-vulkan.so" }[process.platform];
if (!LIBRARY) throw new Error("macOS uses Metal, which the released library has");

const run = (command, ...args) => execFileSync(command, args, { stdio: "inherit" });
const source = path.join(root, ".cache", "whisper-source");
const build = path.join(source, "build");
fs.rmSync(source, { recursive: true, force: true });
run("git", "init", "-q", source);
run("git", "-C", source, "fetch", "-q", "--depth", "1", "https://github.com/ggml-org/whisper.cpp", COMMIT);
run("git", "-C", source, "checkout", "-q", "FETCH_HEAD");
// Vulkan's SDK has these headers, and not everywhere the file that says so to CMake.
const headers = path.join(source, "spirv-headers");
fs.mkdirSync(headers);
fs.writeFileSync(
  path.join(headers, "SPIRV-HeadersConfig.cmake"),
  "add_library(SPIRV-Headers::SPIRV-Headers INTERFACE IMPORTED)\n",
);
const options = {
  "SPIRV-Headers_DIR": headers,
  CMAKE_BUILD_TYPE: "Release",
  BUILD_SHARED_LIBS: "ON",
  GGML_BACKEND_DL: "ON",
  GGML_VULKAN: "ON",
  GGML_CPU: "OFF",
  GGML_NATIVE: "OFF",
  WHISPER_BUILD_TESTS: "OFF",
  WHISPER_BUILD_EXAMPLES: "OFF",
};
run("cmake", "-S", source, "-B", build, ...Object.entries(options).map(([name, value]) => `-D${name}=${value}`));
run("cmake", "--build", build, "--config", "Release", "--target", "ggml-vulkan", "--parallel");
const gpu = path.join(await whisperDir(), "gpu");
fs.mkdirSync(gpu, { recursive: true });
fs.copyFileSync(path.join(build, LIBRARY), path.join(gpu, path.basename(LIBRARY)));
fs.rmSync(source, { recursive: true });
console.log(`whisper.cpp ${VERSION} with Vulkan: ${gpu}`);
