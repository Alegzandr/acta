import fs from "node:fs";
import { expect, test } from "vitest";
import { AgeWriter, ageDecrypt, ageUnwrap, ageWrap, sourceOf } from "../src/core/age.ts";
import { refused } from "./helpers.ts";

const pass = Buffer.from("correct horse battery");
const CHUNK = 64 * 1024;

test("what one side writes the other reads, at every chunk boundary", async () => {
  for (const size of [0, 1, CHUNK - 1, CHUNK, CHUNK + 1, 2 * CHUNK, 3 * CHUNK + 7]) {
    const plain = Buffer.alloc(size, size % 251);
    const file = await ageWrap(pass, plain, 4);
    expect((await ageUnwrap(pass, file, 4)).equals(plain), `${size} bytes`).toBe(true);
  }
});

test("writes of any size give one stream", async () => {
  const parts: Uint8Array[] = [];
  const writer = await AgeWriter.create(pass, 4, (bytes) => parts.push(bytes));
  const plain = Buffer.from(Array.from({ length: 200_000 }, (_, i) => i % 256));
  for (let at = 0, n = 1; at < plain.length; at += n, n = (n * 3) % 70_001) writer.write(plain.subarray(at, at + n));
  writer.end();
  expect((await ageUnwrap(pass, Buffer.concat(parts), 4)).equals(plain)).toBe(true);
});

test("a wrong passphrase, a changed byte and a cut file are told apart", async () => {
  const file = await ageWrap(pass, Buffer.alloc(2 * CHUNK, 1), 4);
  expect(await refused(ageUnwrap(Buffer.from("wrong"), file, 4))).toBe("wrong_passphrase: wrong passphrase");
  const damage = "damaged: the file is damaged or incomplete";
  const payload = file.length - 2 * (CHUNK + 16);
  for (const at of [payload - 1, payload, payload + CHUNK + 16, file.length - 1]) {
    const changed = Buffer.from(file);
    changed[at] = (changed[at] as number) ^ 1;
    expect(await refused(ageUnwrap(pass, changed, 4)), `byte ${at}`).toBe(damage);
  }
  // Cut inside the header, before the nonce, at a chunk's end, and inside a chunk.
  for (const end of [40, payload - 16, payload, payload + CHUNK + 16, file.length - 1]) {
    expect(await refused(ageUnwrap(pass, file.subarray(0, end), 4)), `${end} bytes`).toBe(damage);
  }
  expect(await refused(ageUnwrap(pass, Buffer.concat([file, Buffer.alloc(1)]), 4))).toBe(damage);
});

test("other files, and more work than allowed, are refused before scrypt", async () => {
  const not = "invalid: this is not a file protected by a passphrase";
  expect(await refused(ageUnwrap(pass, Buffer.from("PK\u0003\u0004 something else entirely"), 4))).toBe(not);
  expect(await refused(ageUnwrap(pass, Buffer.alloc(0), 4))).toBe(not);
  const key = "age-encryption.org/v1\n-> X25519 abc\nabc\n--- abc\n";
  expect(await refused(ageUnwrap(pass, Buffer.from(key), 4))).toBe(not);
  const file = (await ageWrap(pass, Buffer.from("x"), 4)).toString("latin1");
  const forged = Buffer.from(file.replace(/ 4\n/, " 40\n"), "latin1");
  expect(await refused(ageUnwrap(pass, forged, 20))).toBe(not);
});

test("a file of the Rust app opens", async () => {
  const file = fs.readFileSync(new URL("fixtures/alexandre-0.7.0.acta-backup", import.meta.url));
  const text = Buffer.concat([...(await ageDecrypt(sourceOf(file), pass, 20))]).toString();
  expect(JSON.parse(text)).toMatchObject({ format: "acta", version: 6 });
});
