import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { strength } from "../src/core/strength.ts";
import { parseEnv } from "../src/core/vault/env.ts";
import { generatePassword } from "../src/core/vault/generator.ts";
import {
  CHAR_SETS,
  clampGenerator,
  DEFAULT_GENERATOR,
  generatorBits,
  generatorStrength,
} from "../src/core/vault/generator-options.ts";
import {
  BUILTIN_NAMES,
  defaultPort,
  isBuiltinName,
  isSecretField,
  masterPasswordStrength,
  refName,
  siteLabel,
} from "../src/core/vault/model.ts";
import {
  checkRecoveryInput,
  generateRecoveryKey,
  readRecoveryKey,
  recoveryFile,
  recoveryWords,
  wordsOfFile,
} from "../src/core/vault/recovery.ts";
import { normaliseSite, siteMatches } from "../src/core/vault/site.ts";
import { base32Decode, base32Encode, parseTotp, totpCode, totpUri } from "../src/core/vault/totp.ts";
import { words } from "../src/core/vault/words.ts";
import { refusal } from "./helpers.ts";

describe("templates and names", () => {
  it("know the ports and the names a field never takes", () => {
    expect(defaultPort("server", "rdp")).toBe(3389);
    expect(defaultPort("server", null)).toBe(22);
    expect(defaultPort("server", "other")).toBeNull();
    expect(defaultPort("database", null)).toBe(5432);
    expect(defaultPort("login", null)).toBeNull();
    expect(BUILTIN_NAMES).toHaveLength(18);
    expect(isBuiltinName("Password") && isBuiltinName("HOST")).toBe(true);
    expect(isBuiltinName("Security_answer")).toBe(false);
    expect(["password", "field:x"].every(isSecretField)).toBe(true);
    expect(["field:", "token", 3].some(isSecretField)).toBe(false);
  });

  it("write a field's name as a reference", () => {
    const written = ["Security answer", "DB_PASSWORD", "Clé", "a -- b"].map(refName);
    expect(written).toEqual(["Security_answer", "DB_PASSWORD", "Cl_", "a_b"]);
  });

  it("rate a master password", () => {
    expect(masterPasswordStrength("elevenchars")).toBe("too_short");
    expect(masterPasswordStrength("twelve chars")).not.toBe("too_short");
    expect(masterPasswordStrength("violet anchor pebble trumpet")).toBe("strong");
    expect(["aaaaaaa", "12345678", "aaaaaaaaaaaa", "Password1!"].map(strength)).toEqual([
      "too_short",
      "weak",
      "weak",
      "fair",
    ]);
  });
});

describe(".env texts", () => {
  const read = (text: string) => {
    const { variables, ...rest } = parseEnv(text);
    return { variables: [...variables], ...rest };
  };

  it("are read with comments, export and Windows line ends", () => {
    const text =
      "# Shop of Alexandre\n\nexport STRIPE_KEY = sk_test_fake # live one elsewhere\nDB_HOST=db.example.com\r\nEMPTY=\nLATER= # to set\nURL=https://example.com/#anchor\n";
    expect(read(text)).toEqual({
      variables: [
        ["STRIPE_KEY", "sk_test_fake"],
        ["DB_HOST", "db.example.com"],
        ["EMPTY", ""],
        ["LATER", ""],
        ["URL", "https://example.com/#anchor"],
      ],
      skipped: [],
      reserved: [],
    });
  });

  it("keep quoted values, over several lines too", () => {
    const text =
      'A="line one\\nline \\"two\\"" # note\nB=\'literal \\n $HOME\'\nKEY="-----BEGIN\nfake\n-----END"\nLAST=1';
    expect(read(text).variables).toEqual([
      ["A", 'line one\nline "two"'],
      ["B", "literal \\n $HOME"],
      ["KEY", "-----BEGIN\nfake\n-----END"],
      ["LAST", "1"],
    ]);
  });

  it("skip bad lines by number and keep the last value of a name", () => {
    const text = "A=1\nnot a variable\n9BAD=2\nA=3\nC=\"never closed\nD=4\nE='x' junk\nF=5\n";
    expect(read(text)).toEqual({
      variables: [
        ["A", "3"],
        ["D", "4"],
        ["F", "5"],
      ],
      skipped: [2, 3, 5, 7],
      reserved: [],
    });
  });

  it("leave built-in names out, and name them", () => {
    expect(read('PORT=3000\nPassword="x\ny"\nAPI_URL=fake\nport=1\nPORT=2\n')).toEqual({
      variables: [["API_URL", "fake"]],
      skipped: [],
      reserved: ["PORT", "Password", "port"],
    });
    expect(read('PASSWORD="never closed\nUSER=Alexandre\n')).toEqual({
      variables: [["USER", "Alexandre"]],
      skipped: [1],
      reserved: [],
    });
  });

  it("are read whatever their size", () => {
    expect(parseEnv(`KEY="${"x\\n".repeat(300_000)}"\n`).variables.get("KEY")).toHaveLength(600_000);
  });
});

describe("sites", () => {
  it.each([
    ["github.com", "https://github.com"],
    ["  GitHub.COM  ", "https://github.com"],
    ["https://github.com/login?return=1#x", "https://github.com"],
    ["HTTP://LocalHost:5173/app", "http://localhost:5173"],
    ["*.example.com", "https://*.example.com"],
    ["*.example.co.uk", "https://*.example.co.uk"],
    ["*.alexandre.github.io", "https://*.alexandre.github.io"],
    ["*.example.internal", "https://*.example.internal"],
    ["https://github.com:443", "https://github.com"],
    ["http://example.com:80", "http://example.com"],
    ["https://example.com:80", "https://example.com:80"],
    ["http://intranet:8080", "http://intranet:8080"],
    ["example.com.", "https://example.com"],
    ["http://[::1]:3000", "http://[::1]:3000"],
    ["10.0.0.1:8080", "https://10.0.0.1:8080"],
  ])("%s is stored as %s", (typed, stored) => {
    expect(normaliseSite(typed)).toBe(stored);
  });

  it.each([
    ...["", "https://", "ftp://example.com", "javascript:alert(1)", "user:pass@example.com"],
    ...["https://alexandre@example.com", "a.*.example.com", "*example.com", "*", "*.com", "*.co.uk", "*.github.io"],
    ...["*.myshopify.com", "*.gov.in", "*.s3.amazonaws.com", "exa mple.com", "example..com", "-example.com"],
    ...["example.com:0", "example.com:99999", "example.com:+80", "example.com:", "[::1", "é.com", "a\\b.com"],
  ])("%s is refused", (typed) => {
    expect(refusal(() => normaliseSite(typed))).toMatch(/^invalid: type a host/);
  });

  it("are shown without https", () => {
    expect(["https://github.com", "http://localhost:5173", "https://*.example.com"].map(siteLabel)).toEqual([
      "github.com",
      "http://localhost:5173",
      "*.example.com",
    ]);
  });

  it.each([
    ["https://github.com", "https://github.com/login?x=1"],
    ["https://github.com", "https://GitHub.com:443/"],
    ["http://localhost:5173", "http://localhost:5173/app"],
    ["https://*.example.com", "https://login.example.com/"],
    ["https://*.example.com", "https://a.b.example.com"],
    ["https://*.example.com:8443", "https://id.example.com:8443/"],
    ["http://[::1]:3000", "http://[::1]:3000/"],
  ])("%s matches %s", (site, page) => {
    expect(siteMatches(site, page)).toBe(true);
  });

  it.each([
    ["https://github.com", "http://github.com/"],
    ["https://github.com", "https://github.com:8443/"],
    ["https://github.com", "https://api.github.com/"],
    ["https://github.com", "https://github.com.evil.example/"],
    ["https://github.com", "https://evilgithub.com/"],
    ["https://github.com", "https://alexandre@github.com/"],
    ["https://github.com", "github.com"],
    ["https://github.com", "about:blank"],
    ["https://github.com", "data:text/html,x"],
    ["https://*.example.com", "https://example.com/"],
    ["https://*.example.com", "https://badexample.com/"],
    ["https://*.example.com", "http://login.example.com/"],
    ["https://*.example.com", "https://login.example.com:8443/"],
    ["https://*.com", "https://github.com/"],
    // Stored before the public suffix rule: read again, they never match.
    ["https://*.co.uk", "https://bank.co.uk/"],
    ["https://*.github.io", "https://alexandre.github.io/"],
    ["https://*.0.1", "https://10.0.0.1/"],
    ["not a site", "https://github.com/"],
    ["https://github.com", "https://*.github.com/"],
  ])("%s does not match %s", (site, page) => {
    expect(siteMatches(site, page)).toBe(false);
  });
});

describe("one-time codes", () => {
  // RFC 6238, appendix B.
  const seed = "1234567890".repeat(7);
  it.each([
    ["SHA1", 20, ["94287082", "07081804", "14050471", "89005924", "69279037", "65353130"]],
    ["SHA256", 32, ["46119246", "68084774", "67062674", "91819424", "90698825", "77737706"]],
    ["SHA512", 64, ["90693936", "25091201", "99943326", "93441116", "38618901", "47863826"]],
  ] as const)("follow the RFC with %s", (algorithm, length, codes) => {
    const secret = base32Encode(Buffer.from(seed.slice(0, length)));
    const totp = parseTotp(
      `otpauth://totp/Example:alexandre@example.com?secret=${secret}&issuer=Example&algorithm=${algorithm}&digits=8&period=30`,
    );
    const times = [59, 1111111109, 1111111111, 1234567890, 2000000000, 20000000000];
    expect(times.map((time) => totpCode(totp, time).code)).toEqual(codes);
  });

  it("read base32", () => {
    expect(base32Encode(Buffer.from("foobar"))).toBe("MZXW6YTBOI");
    expect(base32Decode("MZXW6YTBOI======")?.toString()).toBe("foobar");
    expect(base32Decode("mzxw6ytboi")?.toString()).toBe("foobar");
    expect(base32Decode("MZXW1")).toBeNull();
  });

  it("read a setup key with the usual settings", () => {
    const totp = parseTotp("gezd gnbv gy3t qojq gezd-gnbv-gy3t-qojq");
    expect(totp).toMatchObject({ algorithm: "SHA1", digits: 6, period: 30 });
    expect(totpCode(totp, 59)).toEqual({ code: "287082", secondsLeft: 1 });
    expect(totpCode(totp, 60).secondsLeft).toBe(30);
  });

  it("are stored as a link that reads back the same", () => {
    const totp = parseTotp(
      "otpauth://totp/GitHub:alexandre?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=Git%20Hub&digits=8&period=60&algorithm=sha256",
    );
    expect(totp).toMatchObject({ label: "GitHub:alexandre", issuer: "Git Hub", algorithm: "SHA256" });
    expect(parseTotp(totpUri(totp))).toEqual(totp);
    expect(totpUri(parseTotp("GEZDGNBVGY3TQOJQ"))).toBe(
      "otpauth://totp/?secret=GEZDGNBVGY3TQOJQ&algorithm=SHA1&digits=6&period=30",
    );
  });

  it("refuse the rest without quoting it", () => {
    const q = "GEZDGNBVGY3TQOJQ";
    for (const bad of [
      ...["", "otpauth://totp/x", "otpauth://totp/x?secret=", "otpauth://totp/x?secret=GEZDGNBV"],
      ...[`otpauth://totp/x?secret=${q}&digits=5`, `otpauth://totp/x?secret=${q}&algorithm=MD5`],
      ...[`otpauth://totp/x?secret=${q}&period=0`, `otpauth://sms/x?secret=${q}`, `otpauth://totp/%zz?secret=${q}`],
      ...["https://example.com", "not base32 at all 1890"],
    ]) {
      expect(refusal(() => parseTotp(bad))).toBe("invalid: paste the otpauth:// link or the setup key the site shows");
    }
    expect(refusal(() => parseTotp(`otpauth://hotp/x?secret=${q}&counter=1`))).toContain("HOTP");
  });
});

describe("the generator", () => {
  it("uses the chosen sets, all of them", () => {
    const sets = { upper: false, lower: true, digits: true, symbols: false };
    for (let i = 0; i < 200; i++) {
      expect(generatePassword({ mode: "chars", length: 8, sets })).toMatch(/^(?=.*[a-z])(?=.*\d)[a-z\d]{8}$/);
    }
    const made = generatePassword(DEFAULT_GENERATOR);
    expect(made).toHaveLength(24);
    expect([...made].some((c) => CHAR_SETS.symbols.includes(c))).toBe(true);
    expect(generatePassword(DEFAULT_GENERATOR)).not.toBe(made);
  });

  it("joins words of the list", () => {
    const made = generatePassword({ mode: "words", words: 5, separator: "dot" }).split(".");
    expect(made).toHaveLength(5);
    expect(made.every((word) => words().includes(word))).toBe(true);
  });

  it("takes any options and makes them usable", () => {
    const none = { upper: false, lower: false, digits: false, symbols: false };
    expect(generatePassword(clampGenerator({ mode: "chars", length: 2, sets: none }))).toMatch(/^[a-z]{8}$/);
    expect(clampGenerator({ mode: "chars", length: 1e9, sets: { digits: true } })).toMatchObject({ length: 128 });
    expect(clampGenerator({ mode: "words", words: 99, separator: "x" })).toEqual({
      ...{ mode: "words", words: 12, separator: "hyphen" },
    });
    expect([null, "x", { mode: "constructor" }].map(clampGenerator)).toEqual(Array(3).fill(DEFAULT_GENERATOR));
  });

  it("tells what they are worth", () => {
    expect(generatorBits(DEFAULT_GENERATOR)).toBeCloseTo(24 * Math.log2(90));
    expect(generatorBits({ mode: "words", words: 6, separator: "hyphen" })).toBeCloseTo(77.55, 2);
    expect([59.9, 60, 79.9, 80].map(generatorStrength)).toEqual(["weak", "fair", "fair", "strong"]);
  });
});

describe("the recovery key", () => {
  it("draws from EFF's long list, the Rust app's", () => {
    expect([words()[0], words().at(-1), new Set(words()).size]).toEqual(["abacus", "zoom", 7776]);
  });

  it("reads back from its words", () => {
    const keys = [0, 0xff, 0x80, 1].map((fill) => Buffer.alloc(32, fill));
    for (let i = 0; i < 50; i++) keys.push(generateRecoveryKey());
    for (const key of keys) {
      const list = recoveryWords(key);
      expect(list).toHaveLength(24);
      expect(readRecoveryKey(list.join(" "))?.equals(key)).toBe(true);
      expect(readRecoveryKey(list.join(",\n ").toUpperCase())?.equals(key)).toBe(true);
    }
  });

  it("refuses a word changed", () => {
    const list = recoveryWords(generateRecoveryKey());
    list[5] = list[5] === "abacus" ? "zoom" : "abacus";
    expect(readRecoveryKey(list.join(" "))).toBeNull();
    expect(checkRecoveryInput(list.join(" "))).toEqual({ state: "invalid" });
    expect(checkRecoveryInput(Array(24).fill("zoom").join(" "))).toEqual({ state: "invalid" });
  });

  it("says what the field holds while it is typed", () => {
    expect(checkRecoveryInput("")).toEqual({ state: "typing", count: 0 });
    expect(checkRecoveryInput("cob")).toEqual({ state: "typing", count: 1 });
    expect(checkRecoveryInput("unpavd ")).toEqual({ state: "unknown_word", word: "unpavd" });
    expect(checkRecoveryInput("unpavd abacus")).toEqual({ state: "unknown_word", word: "unpavd" });
    expect(checkRecoveryInput(recoveryWords(generateRecoveryKey()).join(" "))).toEqual({ state: "valid" });
  });

  it("is read from its saved file by the numbers", () => {
    const key = generateRecoveryKey();
    const file = recoveryFile(key, "Acta vault recovery key", "24 Dec 2026").toString();
    expect(file).toMatch(/^Acta vault recovery key\n24 Dec 2026\n\n1\. /);
    expect(wordsOfFile(file)).toBe(recoveryWords(key).join(" "));
    expect(readRecoveryKey(file.replaceAll("\n", "\r\n"))?.equals(key)).toBe(true);
    expect(checkRecoveryInput(file)).toEqual({ state: "valid" });
    expect(wordsOfFile("Acta vault recovery key\n1. abacus\n")).toBeNull();
    expect(wordsOfFile("nothing here")).toBeNull();
    expect(checkRecoveryInput("999999999. abacus\n")).toMatchObject({ state: "typing" });
  });
});

// ADR 0018, 3 to 5: agents never open the vault, nor change who may use it or where.
it("the command line and the MCP server never touch what is sealed", () => {
  const dir = path.join(import.meta.dirname, "../src/cli");
  const banned = /unlocked\.ts|UnlockedVault|setVaultAccess|updateVaultEntry|core\/api\.ts/;
  const files = fs.readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts"));
  expect(files.filter((f) => banned.test(fs.readFileSync(path.join(dir, f), "utf8")))).toEqual([]);
});
