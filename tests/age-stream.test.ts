import fs from "node:fs";
import { expect, test } from "vitest";
import { AgeError, AgeWriter, decrypt, decryptStream, encrypt, sourceOf } from "../src/core/age.ts";

const pass = Buffer.from("correct horse battery");
const CHUNK = 64 * 1024;
const failure = (promise: Promise<unknown>) =>
  promise.then(
    () => "opened",
    (error) => (error instanceof AgeError ? error.failure : `unexpected ${error}`),
  );

test("writes of any size give one stream", async () => {
  const parts: Uint8Array[] = [];
  const writer = await AgeWriter.create(pass, 4, (bytes) => parts.push(bytes));
  const plain = Buffer.from(Array.from({ length: 200_000 }, (_, i) => i % 256));
  for (let at = 0, n = 1; at < plain.length; at += n, n = (n * 3) % 70_001) writer.write(plain.subarray(at, at + n));
  writer.end();
  expect((await decrypt(Buffer.concat(parts), pass)).equals(plain)).toBe(true);
});

test("a changed byte, a cut file and added bytes are damage", async () => {
  const file = await encrypt(Buffer.alloc(2 * CHUNK, 1), pass, 4);
  const payload = file.length - 2 * (CHUNK + 16);
  for (const at of [payload - 1, payload, payload + CHUNK + 16, file.length - 1]) {
    const changed = Buffer.from(file);
    changed[at] = (changed[at] as number) ^ 1;
    expect(await failure(decrypt(changed, pass)), `byte ${at}`).toBe("damaged");
  }
  // Cut inside the header, before the nonce, at a chunk's end, and inside a chunk.
  for (const end of [0, 40, payload - 16, payload, payload + CHUNK + 16, file.length - 1]) {
    expect(await failure(decrypt(file.subarray(0, end), pass)), `${end} bytes`).toBe("damaged");
  }
  expect(await failure(decrypt(Buffer.concat([file, Buffer.alloc(1)]), pass))).toBe("damaged");
});

test("a file for a key, not a passphrase, is refused", async () => {
  const key = "age-encryption.org/v1\n-> X25519 abc\nabc\n--- abc\n";
  expect(await failure(decrypt(Buffer.from(key), pass))).toBe("damaged");
});

test("a backup of the Rust app opens", async () => {
  const file = fs.readFileSync(new URL("fixtures/alexandre-0.7.0.acta-backup", import.meta.url));
  const text = Buffer.concat([...(await decryptStream(sourceOf(file), pass))]).toString();
  expect(JSON.parse(text)).toMatchObject({ format: "acta", version: 6 });
});
