/**
 * Windows Hello for the vault (ADR 0018, amendment of 2026-12-15): one key of
 * the `KeyCredentialManager` per vault, asked to sign the vault's challenge at
 * each unlock. Windows draws its own prompt. 0.7.0 used the same names, so
 * what it set up still works.
 *
 * WinRT is called through its binary interface: its objects are tables of
 * functions, by number, and an operation is asked every so often whether it
 * is over, only while Windows waits for the person.
 */
import { createHash } from "node:crypto";
import { loadNative } from "../../core/native.ts";
import { helloChallenge } from "../../core/vault/crypto.ts";

/** A signature, or why there is none: closed by the person, no key for this vault here, or an error. */
export type HelloAnswer = Buffer | "cancelled" | "no_key" | "failed";

export interface Hello {
  /** Whether a PIN is set up on this computer. Throws when Windows cannot be asked. */
  supported(): Promise<boolean>;
  /** Makes the vault's key, in place of any earlier one, and signs with it. */
  enrol(vaultUuid: string): Promise<HelloAnswer>;
  sign(vaultUuid: string): Promise<HelloAnswer>;
  /** Deletes the vault's key. */
  forget(vaultUuid: string): Promise<void>;
}

const keyName = (vaultUuid: string) => `Acta vault ${vaultUuid}`;

/**
 * Development only, so that a test never raises a real prompt: `ok` signs with
 * a key made from ACTA_DEV_HELLO_DEVICE, `cancel`, `missing` and `fail` do
 * not, `none` has no PIN.
 */
export function fakeHello(mode: string, device: string): Hello {
  const answer = async (vaultUuid: string): Promise<HelloAnswer> => {
    if (mode === "ok") {
      return createHash("sha256").update(`acta dev hello ${device}`).update(helloChallenge(vaultUuid)).digest();
    }
    return mode === "cancel" ? "cancelled" : mode === "missing" ? "no_key" : "failed";
  };
  return { supported: async () => mode !== "none", enrol: answer, sign: answer, forget: async () => {} };
}

type Pointer = bigint;

/** The place of each function after the six every WinRT object starts with. */
const RELEASE = 2;
const IS_SUPPORTED = 6;
const REQUEST_CREATE = 8;
const OPEN = 9;
const DELETE = 10;
const CREDENTIAL = 6;
const RETRIEVAL_STATUS = 7;
const REQUEST_SIGN = 9;
const SIGNATURE = 6;
const SIGN_STATUS = 7;
const CREATE_FROM_BYTES = 9;
const COPY_TO_BYTES = 10;
const ASYNC_STATUS = 7;
const GET_RESULTS = 8;

const MANAGER = { name: "Windows.Security.Credentials.KeyCredentialManager", id: "6aac468b0ef14ce082904106da6a63b5" };
const BUFFERS = { name: "Windows.Security.Cryptography.CryptographicBuffer", id: "320b7e223cb04cdf86631d28910065eb" };
const ASYNC_INFO = "0000003600000000c000000000000046";
const REPLACE_EXISTING = 0;
const STARTED = 0;
const COMPLETED = 1;
const ASK_EVERY_MS = 100;

/** Its first three parts are little-endian numbers. */
function guid(hex: string): Buffer {
  const bytes = Buffer.from(hex, "hex");
  bytes.subarray(0, 4).reverse();
  bytes.subarray(4, 6).reverse();
  bytes.subarray(6, 8).reverse();
  return bytes;
}

/** `KeyCredentialStatus`. */
const refusal = (status: number) => (status === 3 ? "cancelled" : status === 2 ? "no_key" : "failed");

export function windowsHello(): Hello {
  const koffi = loadNative<typeof import("koffi")>("koffi");
  const combase = koffi.load("combase.dll");
  const initialize = combase.func("int32 RoInitialize(int32 type)");
  const getFactory = combase.func("int32 RoGetActivationFactory(void *name, const void *id, _Out_ void **factory)");
  const createString = combase.func("int32 WindowsCreateString(str16 text, uint32 length, _Out_ void **string)");
  const deleteString = combase.func("int32 WindowsDeleteString(void *string)");
  const freeMemory = koffi.load("ole32.dll").func("void CoTaskMemFree(void *memory)");
  const kernel32 = koffi.load("kernel32.dll");
  const moveMemory = kernel32.func("void RtlMoveMemory(void *to, const void *from, size_t bytes)");
  const zeroMemory = kernel32.func("void RtlZeroMemory(void *at, size_t bytes)");
  // Refused when the thread already chose its apartment, as Electron's does: either will do.
  initialize(1);

  const pointerSize = koffi.sizeof("void *");
  const kinds = {
    release: koffi.proto("uint32 ActaRelease(void *self)"),
    query: koffi.proto("int32 ActaQuery(void *self, const void *id, _Out_ void **out)"),
    object: koffi.proto("int32 ActaObject(void *self, _Out_ void **out)"),
    objectFrom: koffi.proto("int32 ActaObjectFrom(void *self, void *from, _Out_ void **out)"),
    create: koffi.proto("int32 ActaCreate(void *self, void *name, int32 option, _Out_ void **out)"),
    number: koffi.proto("int32 ActaNumber(void *self, _Out_ int32 *out)"),
    flag: koffi.proto("int32 ActaFlag(void *self, _Out_ uint8 *out)"),
    fromBytes: koffi.proto("int32 ActaFromBytes(void *self, uint32 length, const void *bytes, _Out_ void **out)"),
    toBytes: koffi.proto("int32 ActaToBytes(void *self, void *from, _Out_ uint32 *length, _Out_ void **bytes)"),
  };

  /** Calls function `slot` of an object; the last value it gives back is returned. */
  function invoke<T>(object: Pointer, slot: number, kind: keyof typeof kinds, ...args: unknown[]): T {
    const table = koffi.decode(object, "void *");
    const out: [T | null] = [null];
    const result = koffi.call(koffi.decode(table, slot * pointerSize, "void *"), kinds[kind], object, ...args, out);
    if (result < 0) throw new Error("windows hello");
    return out[0] as T;
  }

  /** What `action` was given is let go of when it ends. */
  async function using<T>(work: (own: (object: Pointer) => Pointer) => Promise<T>): Promise<T> {
    const owned: Pointer[] = [];
    try {
      return await work((object) => {
        if (!object) throw new Error("windows hello");
        owned.push(object);
        return object;
      });
    } finally {
      for (const object of owned.reverse()) {
        koffi.call(
          koffi.decode(koffi.decode(object, "void *"), RELEASE * pointerSize, "void *"),
          kinds.release,
          object,
        );
      }
    }
  }

  function withString<T>(text: string, action: (string: Pointer) => T): T {
    const out: [Pointer | null] = [null];
    if (createString(text, text.length, out) < 0) throw new Error("windows hello");
    try {
      return action(out[0] as Pointer);
    } finally {
      deleteString(out[0]);
    }
  }

  const factory = ({ name, id }: { name: string; id: string }): Pointer =>
    withString(name, (string) => {
      const out: [Pointer | null] = [null];
      if (getFactory(string, guid(id), out) < 0) throw new Error("windows hello");
      return out[0] as Pointer;
    });

  /** Waits for an operation, whose result is then there to take. */
  async function over(operation: Pointer): Promise<void> {
    await using(async (own) => {
      const info = own(invoke(operation, 0, "query", guid(ASYNC_INFO)));
      for (;;) {
        const status = invoke<number>(info, ASYNC_STATUS, "number");
        if (status === COMPLETED) return;
        if (status !== STARTED) throw new Error("windows hello");
        await new Promise((done) => setTimeout(done, ASK_EVERY_MS));
      }
    });
  }

  /** Signs with the key that `start` asks for. */
  const signed = (vaultUuid: string, start: (manager: Pointer, name: Pointer) => Pointer): Promise<HelloAnswer> =>
    using(async (own): Promise<HelloAnswer> => {
      const manager = own(factory(MANAGER));
      const asked = own(withString(keyName(vaultUuid), (name) => start(manager, name)));
      await over(asked);
      const found = own(invoke(asked, GET_RESULTS, "object"));
      const status = invoke<number>(found, RETRIEVAL_STATUS, "number");
      if (status !== 0) return refusal(status);
      const key = own(invoke(found, CREDENTIAL, "object"));
      const buffers = own(factory(BUFFERS));
      const challenge = helloChallenge(vaultUuid);
      const data = own(invoke(buffers, CREATE_FROM_BYTES, "fromBytes", challenge.length, challenge));
      const signing = own(invoke(key, REQUEST_SIGN, "objectFrom", data));
      await over(signing);
      const answer = own(invoke(signing, GET_RESULTS, "object"));
      const outcome = invoke<number>(answer, SIGN_STATUS, "number");
      if (outcome !== 0) return refusal(outcome);
      const signature = own(invoke(answer, SIGNATURE, "object"));
      const length: [number] = [0];
      const bytes = invoke<Pointer>(buffers, COPY_TO_BYTES, "toBytes", signature, length);
      if (!bytes) return "failed";
      const copy = Buffer.alloc(length[0]);
      moveMemory(copy, bytes, copy.length);
      zeroMemory(bytes, copy.length);
      freeMemory(bytes);
      return copy.length > 0 ? copy : "failed";
    }).catch(() => "failed" as const);

  return {
    supported: () =>
      using(async (own) => {
        const asked = own(invoke(own(factory(MANAGER)), IS_SUPPORTED, "object"));
        await over(asked);
        return invoke<number>(asked, GET_RESULTS, "flag") === 1;
      }),
    enrol: (vaultUuid) =>
      signed(vaultUuid, (manager, name) => invoke(manager, REQUEST_CREATE, "create", name, REPLACE_EXISTING)),
    sign: (vaultUuid) => signed(vaultUuid, (manager, name) => invoke(manager, OPEN, "objectFrom", name)),
    forget: (vaultUuid) =>
      using(async (own) => {
        const manager = own(factory(MANAGER));
        await over(own(withString(keyName(vaultUuid), (name) => invoke(manager, DELETE, "objectFrom", name))));
      }),
  };
}
