/**
 * Brings whisper.cpp, which dictation runs (ADR 0014): the library its project
 * releases, pinned by hash, and the model that tells speech from noise.
 *
 *   node scripts/whisper.mjs     into .cache/whisper/<channel>, where `npm start` and the tests look
 *
 * A new version: read `whisper.h` again against src/main/voice/whisper.ts.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { root } from "./build.mjs";
import { currentChannel, TARGETS } from "./native.mjs";

export const VERSION = "1.9.2";
const RELEASE = `https://github.com/ggml-org/whisper.cpp/releases/download/v${VERSION}`;
const SOURCES = `https://raw.githubusercontent.com/ggml-org/whisper.cpp/v${VERSION}`;
const FILES = [
  {
    as: "ggml-silero-v6.2.0.bin",
    // The one of its own tests is ggml-org/whisper-vad's, byte for byte.
    url: `${SOURCES}/models/for-tests-silero-v6.2.0-ggml.bin`,
    sha256: "2aa269b785eeb53a82983a20501ddf7c1d9c48e33ab63a41391ac6c9f7fb6987",
  },
  // For the tests only: a model whose weights are made up, and a recorded sentence in the public domain.
  {
    as: "test-model.bin",
    url: `${SOURCES}/models/for-tests-ggml-tiny.bin`,
    sha256: "c486fb9f14a28b1c1dc252741a431646cc573450c900b9d9c406e10294aa01e6",
  },
  {
    as: "test-speech.wav",
    url: `${SOURCES}/samples/jfk.wav`,
    sha256: "59dfb9a4acb36fe2a2affc14bacbee2920ff435cb13cc314a08c13f66ba7860e",
  },
];
/** By system: the archive, and what is taken from it under which name. */
const ARCHIVES = {
  win32: {
    file: "whisper-bin-x64.zip",
    sha256: "49dcc16de826f20bd53d44f947a1ae49dfa81f86cad67a64d80820cb192d674a",
    dir: "Release",
    keep: (name) => (/^(?:whisper|ggml|ggml-base|ggml-cpu-.*)\.dll$/.test(name) ? name : null),
  },
  linux: {
    file: "whisper-bin-ubuntu-x64.tar.gz",
    sha256: "46811a3ecf584307480a220b9ef5ff81b7b22dc41577cbc274ce3afc61f753b1",
    dir: "whisper-bin-ubuntu-x64",
    // The names they look each other up by, without the links to them.
    keep: (name) =>
      name.startsWith("libggml-cpu-")
        ? name
        : (/^(lib(?:whisper|ggml|ggml-base)\.so\.\d+)\.\d+\.\d+$/.exec(name)?.[1] ?? null),
  },
  darwin: {
    file: `whisper-v${VERSION}-xcframework.zip`,
    sha256: "af74fed13ea7f2d5ca2a39d9f58ec177713fafd7cab63aef4e27b79f3ceca80b",
    dir: "build-apple/whisper.xcframework/macos-arm64_x86_64/whisper.framework/Versions/A",
    keep: (name) => (name === "whisper" ? "libwhisper.dylib" : null),
  },
};
/** GCC's OpenMP, which the Linux library needs: Ubuntu 22.04's, since a newer one refuses older systems. */
const OPENMP = {
  url: "http://archive.ubuntu.com/ubuntu/pool/main/g/gcc-12/libgomp1_12-20220319-1ubuntu1_amd64.deb",
  sha256: "8627999dd5f3d38473774ce7924a62af9a2840b2238bc52611e38257bc140b5d",
};
/** What the library needs that a user's computer may not have, beside it in a package. */
const RUNTIME = ["vcruntime140.dll", "vcruntime140_1.dll", "msvcp140.dll", "vcomp140.dll"];

/** A server that is busy, or a connection that drops, is asked again: a release build must not stop at that. */
export async function download(url, waits = [2_000, 10_000, 30_000]) {
  let status = 0;
  try {
    const response = await fetch(url);
    if (response.ok) return Buffer.from(await response.arrayBuffer());
    status = response.status;
    throw new Error(`${url}: ${status}`);
  } catch (error) {
    const [wait, ...left] = waits;
    if (wait === undefined || (status >= 400 && status < 500 && status !== 429)) throw error;
    await sleep(wait);
    return download(url, left);
  }
}

async function fetchPinned(url, sha256, to) {
  const bytes = await download(url);
  const found = createHash("sha256").update(bytes).digest("hex");
  if (found !== sha256) throw new Error(`${url} is not the file that was pinned (${found})`);
  fs.writeFileSync(to, bytes);
}

/** The folder of a channel's library, brought there the first time. */
export async function whisperDir(channel = currentChannel()) {
  const { platform, arch } = TARGETS[channel];
  const { file, sha256, dir, keep } = ARCHIVES[platform];
  const to = path.join(root, ".cache", "whisper", channel);
  const made = path.join(to, "version");
  const wanted = [sha256, ...FILES.map((one) => one.sha256)].join("\n");
  if (fs.existsSync(made) && fs.readFileSync(made, "utf8") === wanted) return to;
  fs.rmSync(to, { recursive: true, force: true });
  const unpacked = path.join(to, "unpacked");
  fs.mkdirSync(unpacked, { recursive: true });
  const archive = path.join(to, file);
  await Promise.all([
    fetchPinned(`${RELEASE}/${file}`, sha256, archive),
    ...FILES.map(({ as, url, sha256 }) => fetchPinned(url, sha256, path.join(to, as))),
  ]);
  // Only macOS and Windows get a zip, which their own tar reads. Git's, on Windows, does not.
  const tar = process.platform === "win32" ? path.join(process.env.SystemRoot, "System32", "tar.exe") : "tar";
  execFileSync(tar, ["-xf", file, "-C", "unpacked"], { cwd: to });
  for (const name of fs.readdirSync(path.join(unpacked, dir))) {
    const as = keep(name);
    if (as) fs.copyFileSync(path.join(unpacked, dir, name), path.join(to, as));
  }
  if (platform === "darwin") {
    const library = path.join(to, "libwhisper.dylib");
    execFileSync("lipo", [library, "-thin", arch === "x64" ? "x86_64" : arch, "-output", library]);
  }
  fs.rmSync(unpacked, { recursive: true });
  fs.rmSync(archive);
  fs.writeFileSync(made, wanted);
  return to;
}

/** The oldest system that Acta runs on is Ubuntu 22.04's age: what needs a newer one loads here and not there. */
function checkGlibc(dir) {
  const OLDEST = 35;
  for (const name of fs.readdirSync(dir, { recursive: true })) {
    if (!/\.so(?:\.\d+)*$/.test(name)) continue;
    const symbols = execFileSync("objdump", ["-T", path.join(dir, name)], { encoding: "utf8", maxBuffer: 1 << 28 });
    const newest = Math.max(...[...symbols.matchAll(/GLIBC_2\.(\d+)/g)].map(([, minor]) => Number(minor)));
    if (newest > OLDEST) throw new Error(`${name} needs glibc 2.${newest}: build it on Ubuntu 22.04`);
  }
}

/** `<dir>/whisper`, with the runtime a package brings along. */
export async function layOutWhisper(channel, dir) {
  const to = path.join(dir, "whisper");
  fs.cpSync(await whisperDir(channel), to, {
    recursive: true,
    filter: (file) => !/^(?:version|test-.*)$/.test(path.basename(file)),
  });
  if (process.platform === "linux") {
    const unpacked = path.join(dir, "openmp");
    fs.mkdirSync(unpacked);
    const deb = path.join(unpacked, "libgomp1.deb");
    await fetchPinned(OPENMP.url, OPENMP.sha256, deb);
    execFileSync("dpkg-deb", ["-x", deb, unpacked]);
    fs.copyFileSync(path.join(unpacked, "usr/lib/x86_64-linux-gnu/libgomp.so.1"), path.join(to, "libgomp.so.1"));
    fs.rmSync(unpacked, { recursive: true });
    checkGlibc(to);
  }
  if (process.platform === "win32") {
    // Visual Studio's, made to be given with an app.
    const vswhere = path.join(process.env["ProgramFiles(x86)"], "Microsoft Visual Studio/Installer/vswhere.exe");
    for (const name of RUNTIME) {
      const find = `VC\\Redist\\MSVC\\**\\x64\\Microsoft.VC*\\${name}`;
      const [found] = execFileSync(vswhere, ["-latest", "-products", "*", "-find", find], { encoding: "utf8" })
        .split(/\r?\n/)
        .filter(Boolean);
      if (!found) throw new Error(`${name} is not in Visual Studio's redistributable files`);
      fs.copyFileSync(found, path.join(to, name));
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(await whisperDir());
}
