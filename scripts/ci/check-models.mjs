/**
 * Weekly: the speech models Acta downloads are still served with the pinned size and
 * SHA-256 (ADR 0014, 4), so that a file sent again is caught before a user reads
 * "The file did not match". Reads headers only, nothing is downloaded.
 */
import { setTimeout } from "node:timers/promises";
import { MODEL_FILES, MODELS_URL } from "../../src/core/voice/models.ts";

for (const { file, size, sha256 } of Object.values(MODEL_FILES)) {
  // The answer that redirects to the file has its size and hash.
  const ask = () => fetch(MODELS_URL + file, { method: "HEAD", redirect: "manual" });
  let answer = await ask();
  // Too many from this address, which a runner shares with others.
  for (let tries = 0; answer.status === 429 && tries < 4; tries++) {
    await setTimeout(30_000);
    answer = await ask();
  }
  const { status, headers } = answer;
  if (status >= 400) throw new Error(`${file}: Hugging Face answered ${status}`);
  const found = [headers.get("x-linked-size"), headers.get("x-linked-etag")?.replaceAll('"', "")];
  const same = found[0] === String(size) && found[1] === sha256;
  console.log(`${file}: ${same ? "ok" : `size ${found[0]}, SHA-256 ${found[1]}`}`);
  if (same) continue;
  console.log(`::error::${file} is not the one pinned in src/core/voice/models.ts (${size}, ${sha256})`);
  process.exitCode = 1;
}
