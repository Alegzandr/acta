/**
 * The vault for the whole window: its dialog, and what waits for an unlock.
 * Windows Hello draws its own prompt, so an unlock may need no dialog at all.
 */
import {
  createContext,
  lazy,
  type ReactNode,
  Suspense,
  use,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useApp } from "../context.ts";
import { call } from "../data.ts";
import { type Step, stepAfterUnlock, unlockStep, withoutHello } from "./flow.ts";
import { fileProblem } from "./rows.ts";
import { useVault, vaultCall, vaultState } from "./state.ts";

const VaultDialog = lazy(() => import("./dialog.tsx"));

/** What a menu, a setting or a page may ask for. */
export type VaultRequest =
  "create" | "recovery" | "replace_recovery" | "make_recovery" | "hello_setup" | "change_master" | "foreign" | "import";

export interface VaultDoor {
  /** Runs `then` with the vault unlocked: at once, after the unlock, or never if it is given up. */
  unlock(then?: () => void): void;
  ask(request: VaultRequest): void;
}

const DoorContext = createContext<VaultDoor | null>(null);

export function useVaultDoor(): VaultDoor {
  const door = use(DoorContext);
  if (!door) throw new Error("outside the vault");
  return door;
}

/** What the vault still lacks after an unlock, if anything. */
export async function nextStep(after?: { reset?: boolean; fresh?: boolean }): Promise<Step | null> {
  const [info, foreign] = await Promise.all([call("vault.info", null), call("vault.foreignKeys", null)]);
  if (!("ok" in info) || !("ok" in foreign) || !info.ok) return null;
  return stepAfterUnlock(info.ok, foreign.ok, vaultState().windowsHello, after);
}

export function VaultProvider({ children }: { children: ReactNode }) {
  const { t, toast } = useApp();
  const { imported, clearFailed } = useVault();
  const [open, setOpen] = useState<{ step: Step; id: number } | null>(null);
  const waiting = useRef<(() => void) | null>(null);
  /** Windows asks for the PIN: a second press waits for the same answer. */
  const asking = useRef(false);
  const count = useRef(0);

  const show = useCallback((step: Step) => {
    count.current++;
    setOpen({ step, id: count.current });
  }, []);

  /** The dialog closed, or none was needed: what waited runs, or is dropped. */
  const over = useCallback(() => {
    setOpen(null);
    const then = waiting.current;
    waiting.current = null;
    if (vaultState().unlocked) then?.();
  }, []);

  const goOn = useCallback(
    async (after?: { reset?: boolean; fresh?: boolean }) => {
      const step = await nextStep(after);
      if (step) show(step);
      else over();
    },
    [show, over],
  );

  const unlock = useCallback(
    async (then?: () => void) => {
      if (vaultState().unlocked) return then?.();
      if (asking.current) {
        if (then) waiting.current = then;
        return;
      }
      waiting.current = then ?? null;
      asking.current = true;
      const info = await call("vault.info", null);
      const known = "ok" in info ? info.ok : null;
      const step = known && unlockStep(known, vaultState().windowsHello);
      const answer = step === "hello" ? await vaultCall("unlockWithHello", null) : null;
      asking.current = false;
      if (!known || !step) return over();
      if (step !== "hello" || !answer) return step !== "hello" ? show(step) : over();
      if (!("ok" in answer)) show({ name: answer.error.code === "vault_damaged" ? "damaged" : "hello_failed" });
      else if (answer.ok === null) await goOn();
      else if (answer.ok === "cancelled") over();
      else show(answer.ok === "no_key" ? withoutHello(known) : { name: "hello_failed" });
    },
    [show, goOn, over],
  );

  const ask = useCallback(
    async (request: VaultRequest) => {
      switch (request) {
        case "create": {
          if (!vaultState().windowsHello) return show({ name: "create" });
          const supported = await vaultCall("helloSupported", null);
          return show({ name: "ok" in supported && supported.ok ? "intro" : "pin" });
        }
        case "recovery":
          return show({ name: "recovery", why: "plain" });
        case "change_master":
          return show({ name: "change" });
        case "replace_recovery":
          return unlock(() => show({ name: "replace" }));
        case "make_recovery":
          return unlock(vaultState().unlocked ? () => show({ name: "words", why: "make" }) : undefined);
        case "foreign":
          return unlock(vaultState().unlocked ? () => show({ name: "foreign" }) : undefined);
        case "import":
          return unlock(async () => {
            const read = await vaultCall("readExport", null);
            const wrong =
              "ok" in read ? read.ok && "problem" in read.ok && fileProblem(t, read.ok, "file") : t("error.save");
            if (wrong) return toast(wrong, "error");
            if ("ok" in read && read.ok && !("problem" in read.ok)) show({ name: "import", found: read.ok });
          });
        // An unlock offers these too when they are missing.
        case "hello_setup":
          return unlock(vaultState().unlocked ? () => show({ name: "hello_setup", fresh: false }) : undefined);
      }
    },
    [show, unlock, t, toast],
  );

  useEffect(() => {
    if (!imported) return;
    void vaultCall("importSeen", null);
    if (vaultState().unlocked) void goOn({ fresh: imported === "adopted" });
    else void unlock();
  }, [imported, goOn, unlock]);

  useEffect(() => {
    if (clearFailed) toast(t("vault.clear_failed"), "error");
  }, [clearFailed, toast, t]);

  const door = useMemo<VaultDoor>(
    () => ({ unlock: (then) => void unlock(then), ask: (r) => void ask(r) }),
    [unlock, ask],
  );
  return (
    <DoorContext value={door}>
      {children}
      {open && (
        <Suspense>
          <VaultDialog
            key={open.id}
            start={open.step}
            onClose={() => {
              void vaultCall("cancel", null);
              over();
            }}
          />
        </Suspense>
      )}
    </DoorContext>
  );
}
