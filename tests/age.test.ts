import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { AgeError, decrypt, encrypt, workFactor } from "../src/core/age.ts";

const secret = Buffer.from("correct horse battery staple");
const failure = (promise: Promise<unknown>) =>
  promise.then(
    () => "opened",
    (error) => (error instanceof AgeError ? error.failure : `unexpected ${error}`),
  );

describe("age files", () => {
  it("open what the Rust app wrote", async () => {
    const file = fs.readFileSync(path.join(import.meta.dirname, "fixtures", "alexandre-vault-v7.acta-backup"));
    expect(workFactor(file)).toBe(18);
    const plain = await decrypt(file, Buffer.from("correct horse battery"));
    // gzip, then JSON.
    expect(plain.length).toBeGreaterThan(100);
    expect(await failure(decrypt(file, Buffer.from("correct horse batterY")))).toBe("wrong");
  });

  it.each([0, 1, 65_535, 65_536, 65_537, 200_000])("round-trip %i bytes", async (size) => {
    const plain = Buffer.alloc(size, "Alexandre");
    const file = await encrypt(plain, secret, 5);
    expect(file.toString("latin1", 0, 32)).toBe("age-encryption.org/v1\n-> scrypt ");
    expect((await decrypt(file, secret)).equals(plain)).toBe(true);
    // Cut on a chunk's end, or anywhere else.
    expect(await failure(decrypt(file.subarray(0, -1), secret))).toBe("damaged");
    if (size > 65_536) expect(await failure(decrypt(file.subarray(0, 164 + 16 + 65_552), secret))).toBe("damaged");
  });

  it("tell a wrong passphrase from damage", async () => {
    const file = await encrypt(Buffer.from("Alexandre"), secret, 5);
    expect(await failure(decrypt(file, Buffer.from("correct horse battery stapl")))).toBe("wrong");
    expect(await failure(decrypt(Buffer.from("not a wrap"), secret))).toBe("damaged");
    const altered = Buffer.from(file);
    altered[altered.length - 1] = (altered.at(-1) as number) ^ 1;
    expect(await failure(decrypt(altered, secret))).toBe("damaged");
    // The header is signed by the file's own key: another work factor or salt does not pass.
    const asks = (work: string) => Buffer.from(file.toString("latin1").replace(/ 5\n/, ` ${work}\n`), "latin1");
    expect(await failure(decrypt(asks("6"), secret))).toBe("wrong");
    const started = performance.now();
    expect(await failure(decrypt(asks("30"), secret))).toBe("damaged");
    expect(performance.now() - started).toBeLessThan(500);
  });
});
