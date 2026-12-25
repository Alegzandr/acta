/**
 * The vault's one dialog and its steps: making the vault, unlocking it, its
 * recovery key, and the entries of other vaults. What is typed lives in the
 * fields of a step and goes with it.
 */
import { useEffect, useRef, useState } from "react";
import type { WireError } from "../../core/error.ts";
import { type ForeignKey, MASTER_PASSWORD_MIN, masterPasswordStrength } from "../../core/vault/model.ts";
import { dateText } from "../../shared/i18n/time.ts";
import type { Result } from "../../shared/ipc.ts";
import type { ExportPreview, HelloRefusal, SourceFile } from "../../shared/vault.ts";
import { useApp } from "../context.ts";
import { call, useQuery } from "../data.ts";
import {
  Button,
  Checkbox,
  Dialog,
  DialogForm,
  FieldNote,
  Labelled,
  NewSecret,
  RecoveryInput,
  RecoveryWords,
  SecretField,
  Select,
} from "../design/index.ts";
import { useTrashSource } from "./files.tsx";
import { type ForeignWith, foreignWith, otherForeign, type Step } from "./flow.ts";
import { nextStep } from "./provider.tsx";
import { useVault, vaultCall } from "./state.ts";
import { useMenu } from "./use-menu.tsx";

interface StepProps {
  go: (step: Step) => void;
  /** What is left to do after an unlock or a set-up step, or the end. */
  goOn: (after?: { reset?: boolean; fresh?: boolean }) => Promise<void>;
  close: () => void;
  work: Work;
}

interface Work {
  busy: boolean;
  /** Long enough to be told. */
  slow: boolean;
  error: string | null;
  setError: (error: string | null) => void;
  /** Runs one call at a time. A vault that locked meanwhile closes the dialog, which says so of a write. */
  run: <T>(call: Promise<Result<T>>, onDone: (value: T) => unknown, onError?: (error: WireError) => unknown) => void;
}

const SLOW_MS = 400;

function useWork(onLocked: () => void): Work {
  const { t } = useApp();
  const [busy, setBusy] = useState(false);
  const [slow, setSlow] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  useEffect(() => {
    setSlow(false);
    if (!busy) return;
    const timer = setTimeout(() => setSlow(true), SLOW_MS);
    return () => clearTimeout(timer);
  }, [busy]);
  return {
    busy,
    slow,
    error,
    setError,
    run(pending, onDone, onError) {
      setBusy(true);
      setError(null);
      void pending.then(async (result) => {
        if (!live.current) return;
        if ("error" in result && result.error.code === "vault_locked") return onLocked();
        if ("ok" in result) await onDone(result.ok);
        else if (onError) await onError(result.error);
        else setError(t("error.save"));
        if (live.current) setBusy(false);
      });
    },
  };
}

/** Unlocking may be given up at any time; a write goes to its end. */
const INTERRUPTIBLE: Step["name"][] = ["master", "recovery"];
const UNLOCKS: Step["name"][] = [...INTERRUPTIBLE, "hello_failed"];

const OPEN: Step["name"][] = ["replace", "hello_setup", "master_setup", "change", "foreign", "import"];
/**
 * Once the vault locked, what was typed for it goes, and a key on screen opens nothing: what the main
 * process would have kept is gone. The words of a vault not made yet stay.
 */
const needsOpen = (step: Step) => OPEN.includes(step.name) || (step.name === "words" && step.why !== "create");

/** The vault locks under an open step. What is being written ends first, and is told by its own answer. */
function useLockedUnder(step: Step, busy: boolean, onLocked: () => void): void {
  const { unlocked } = useVault();
  const was = useRef(unlocked);
  const locked = useRef(false);
  const tell = useRef(onLocked);
  tell.current = onLocked;
  const applies = needsOpen(step);
  useEffect(() => {
    // One may well start locked.
    if (was.current !== unlocked) locked.current = !unlocked;
    was.current = unlocked;
    if (locked.current && applies && !busy) tell.current();
  }, [unlocked, applies, busy]);
}

export default function VaultDialog({ start, onClose }: { start: Step; onClose: () => void }) {
  const { t, toast } = useApp();
  const [step, setStep] = useState(start);
  const onLocked = () => {
    if (step.name === "words") toast(t("vault.recovery.not_kept"), "error");
    else if (!UNLOCKS.includes(step.name)) toast(t("vault.locked_meanwhile"), "error");
    onClose();
  };
  const work = useWork(onLocked);
  useLockedUnder(step, work.busy, onLocked);
  const go = (next: Step) => {
    work.setError(null);
    setStep(next);
  };
  // The dialog itself gives the focus to its first step only.
  useEffect(() => {
    if (step !== start) document.querySelector<HTMLElement>("dialog [data-autofocus]")?.focus();
  }, [step, start]);
  const props: StepProps = {
    go,
    async goOn(after) {
      const next = await nextStep(after);
      if (next) go(next);
      else onClose();
    },
    close: onClose,
    work,
  };
  return (
    <Dialog
      label={t("vault.title")}
      onClose={() => {
        if (!work.busy || INTERRUPTIBLE.includes(step.name)) onClose();
      }}
    >
      <StepView key={JSON.stringify(step)} step={step} {...props} />
    </Dialog>
  );
}

function StepView({ step, ...props }: StepProps & { step: Step }) {
  switch (step.name) {
    case "pin":
      return <PinFirst {...props} />;
    case "intro":
      return <Intro {...props} />;
    case "words":
      return <Words {...props} why={step.why} />;
    case "replace":
      return <Replace {...props} />;
    case "create":
      return <Create {...props} />;
    case "hello_failed":
      return <HelloFailed {...props} />;
    case "recovery":
      return <Recovery {...props} why={step.why} />;
    case "master":
      return <Master {...props} />;
    case "hello_setup":
      return <HelloSetup {...props} fresh={step.fresh} />;
    case "master_setup":
      return <MasterSetup {...props} />;
    case "change":
      return <Change {...props} />;
    case "foreign":
      return <Foreign {...props} />;
    case "damaged":
      return <Damaged {...props} />;
    case "import":
      return <Import {...props} found={step.found} />;
    case "imported":
      return <Imported {...props} entries={step.entries} source={step.source} />;
  }
}

// ---- the export of another password manager ----

function Import({ found, go, close, work }: StepProps & { found: ExportPreview }) {
  const { t } = useApp();
  const trees = useQuery("records.trees", null).data ?? [];
  const [into, setInto] = useState<number | null>(null);
  const [menu, openMenu] = useMenu();
  const title = t("vault.import.title", { file: found.name });
  if (found.format === null) {
    return (
      <DialogForm
        title={title}
        text={t("vault.import.unknown")}
        onSubmit={close}
        actions={<Cancel close={close} work={work} label={t("common.close")} />}
      />
    );
  }
  const all = t("contact.level.all");
  const places = [{ id: null, title: all }, ...trees.map(({ project }) => ({ id: project.id, title: project.title }))];
  const label = t("vault.import.into");
  return (
    <DialogForm
      title={title}
      text={t("vault.import.meta", {
        format: t(`vault.import.format.${found.format}`),
        entries: t("vault.count", { n: found.entries }),
      })}
      onSubmit={() =>
        work.run(vaultCall("importExport", { projectId: into }), (told) =>
          told ? go({ name: "imported", ...told }) : close(),
        )
      }
      actions={
        <>
          <Cancel close={close} work={work} />
          <Submit work={work} ready={found.entries > 0}>
            {t("vault.import.confirm")}
          </Submit>
        </>
      }
    >
      <Labelled label={label}>
        <Select
          label={label}
          value={places.find(({ id }) => id === into)?.title ?? all}
          onOpen={(at) =>
            openMenu(
              at,
              label,
              places.map(({ id, title }) => ({ label: title, checked: id === into, run: () => setInto(id) })),
            )
          }
        />
      </Labelled>
      <FieldNote>{t("vault.import.access_off")}</FieldNote>
      {found.skipped > 0 && <FieldNote>{t("vault.import.skipped", { n: found.skipped })}</FieldNote>}
      <Problem work={work} />
      {menu}
    </DialogForm>
  );
}

function Imported({ entries, source, close }: StepProps & { entries: number; source: SourceFile }) {
  const { t } = useApp();
  const trash = useTrashSource();
  return (
    <DialogForm
      title={t("vault.import.done", { n: entries })}
      text={t("vault.import.plain_warning")}
      onSubmit={() => {
        trash(source);
        close();
      }}
      actions={
        <>
          <Button onClick={close}>{t("vault.import.keep")}</Button>
          <Button type="submit" variant="primary" data-autofocus>
            {t("vault.import.trash")}
          </Button>
        </>
      }
    />
  );
}

// ---- parts ----

function Cancel({ close, work, label }: Pick<StepProps, "close" | "work"> & { label?: string }) {
  const { t } = useApp();
  return (
    <Button onClick={close} disabled={work.busy}>
      {label ?? t("common.cancel")}
    </Button>
  );
}

/** The button of type submit: "Unlock", then "Unlocking…" once that takes a while. */
function Submit({
  work,
  ready = true,
  busy,
  children,
}: {
  work: Work;
  ready?: boolean;
  busy?: string;
  children: string;
}) {
  return (
    <Button type="submit" variant="primary" disabled={!ready || work.busy}>
      {work.slow && busy ? busy : children}
    </Button>
  );
}

const Problem = ({ work }: { work: Work }) => work.error && <FieldNote tone="danger">{work.error}</FieldNote>;

/** Selects what was wrong, to type over it. */
function reselect(name: string): void {
  setTimeout(() => {
    const field = document.querySelector<HTMLInputElement>(`dialog input[name="${name}"]`);
    field?.focus();
    field?.select();
  });
}

function useNewPassword() {
  const { t } = useApp();
  const [value, setValue] = useState("");
  const [repeat, setRepeat] = useState("");
  const strength = masterPasswordStrength(value);
  const differs = repeat.length >= value.length && repeat !== value;
  const note = !value
    ? undefined
    : differs
      ? { text: t("vault.master.mismatch"), tone: "danger" as const }
      : strength === "too_short"
        ? { text: t("vault.master.short", { n: MASTER_PASSWORD_MIN }) }
        : {
            text: t(`vault.master.${strength}`),
            ...(strength === "weak" && { tone: "warning" as const }),
          };
  return {
    value,
    ready: strength !== "too_short" && repeat === value,
    fields: { value, repeat, onChange: setValue, onRepeat: setRepeat, ...(note && { note }) },
  };
}

// ---- making the vault ----

function PinFirst({ go, close, work }: StepProps) {
  const { t } = useApp();
  // The dialog goes on by itself when the person comes back with a PIN.
  useEffect(() => {
    const look = () =>
      void vaultCall("helloSupported", null).then((answer) => "ok" in answer && answer.ok && go({ name: "intro" }));
    window.addEventListener("focus", look);
    return () => window.removeEventListener("focus", look);
  }, [go]);
  return (
    <DialogForm
      title={t("vault.create.pin_title")}
      text={t("vault.create.pin_body")}
      onSubmit={() => void vaultCall("openSignInOptions", null)}
      actions={
        <>
          <Cancel close={close} work={work} />
          <Submit work={work}>{t("vault.create.open_signin")}</Submit>
        </>
      }
    />
  );
}

function Intro({ go, close, work }: StepProps) {
  const { t } = useApp();
  return (
    <DialogForm
      title={t("vault.create.title")}
      text={t("vault.create.hello_body")}
      onSubmit={() => go({ name: "words", why: "create" })}
      actions={
        <>
          <Cancel close={close} work={work} />
          <Submit work={work}>{t("vault.create.continue")}</Submit>
        </>
      }
    />
  );
}

function Words({ why, goOn, close, work }: StepProps & { why: "create" | "replace" | "make" }) {
  const { t, info } = useApp();
  const [words, setWords] = useState<string[]>([]);
  const [saved, setSaved] = useState<string | null>(null);
  useEffect(() => {
    void vaultCall("showRecovery", null).then((shown) => "ok" in shown && setWords(shown.ok));
  }, []);
  const failed = t(why === "create" ? "vault.create.hello_failed" : "vault.recovery.hello_failed");
  const kept = () =>
    work.run<HelloRefusal | null>(
      vaultCall(why === "create" ? "createWithHello" : "keepRecovery", null),
      (refusal) => (refusal ? work.setError(failed) : goOn()),
      () => work.setError(t("vault.create.failed")),
    );
  const save = () =>
    work.run(vaultCall("saveRecovery", null), (done) => {
      if (done && "file" in done) setSaved(done.file);
      else if (done) work.setError(t("vault.recovery.save_failed", { reason: done.failed }));
    });
  const print = () =>
    work.run(vaultCall("printRecovery", null), (done) => {
      if (done === "failed") work.setError(t("vault.recovery.print_failed"));
    });
  return (
    <DialogForm
      title={t(why === "create" ? "vault.recovery.title" : "vault.recovery.title_new")}
      text={t("vault.recovery.body")}
      onSubmit={kept}
      aside={
        <>
          <Button onClick={save} disabled={work.busy || words.length === 0}>
            {t("vault.recovery.save")}
          </Button>
          {/* On Linux a printed page goes through a file in the clear. */}
          {info.platform !== "linux" && (
            <Button onClick={print} disabled={work.busy || words.length === 0}>
              {t("vault.recovery.print")}
            </Button>
          )}
        </>
      }
      actions={
        <>
          <Cancel close={close} work={work} />
          <Submit work={work} ready={words.length > 0} {...(why === "create" && { busy: t("vault.creating") })}>
            {t("vault.recovery.kept")}
          </Submit>
        </>
      }
    >
      <RecoveryWords words={words} />
      {saved && <FieldNote>{t("vault.recovery.saved", { file: saved })}</FieldNote>}
      <FieldNote>{t("vault.recovery.hint")}</FieldNote>
      <Problem work={work} />
    </DialogForm>
  );
}

function Replace({ go, close, work }: StepProps) {
  const { t } = useApp();
  return (
    <DialogForm
      title={t("vault.replace.title")}
      text={t("vault.replace.body")}
      onSubmit={() => go({ name: "words", why: "replace" })}
      actions={
        <>
          <Cancel close={close} work={work} />
          <Submit work={work}>{t("vault.create.continue")}</Submit>
        </>
      }
    />
  );
}

/** The master password, then "Write it down": one step, so that Back finds what was typed. */
function Create({ close, work }: StepProps) {
  const { t } = useApp();
  const password = useNewPassword();
  const [page, setPage] = useState<"choose" | "write">("choose");
  const [written, setWritten] = useState(false);
  if (page === "choose") {
    return (
      <DialogForm
        key="choose"
        title={t("vault.create.title")}
        text={t("vault.create.body")}
        onSubmit={() => {
          setWritten(false);
          setPage("write");
        }}
        actions={
          <>
            <Cancel close={close} work={work} />
            <Submit work={work} ready={password.ready}>
              {t("vault.create.continue")}
            </Submit>
          </>
        }
      >
        <NewSecret label={t("vault.master")} repeatLabel={t("vault.master_repeat")} {...password.fields} />
      </DialogForm>
    );
  }
  return (
    <DialogForm
      key="write"
      title={t("vault.create.write_title")}
      text={t("vault.create.write_body")}
      onSubmit={() =>
        work.run(vaultCall("createWithPassword", { password: password.value }), close, () =>
          work.setError(t("vault.create.failed")),
        )
      }
      actions={
        <>
          <Button onClick={() => setPage("choose")} disabled={work.busy}>
            {t("vault.create.back")}
          </Button>
          <Submit work={work} ready={written} busy={t("vault.creating")}>
            {t("vault.create.confirm")}
          </Submit>
        </>
      }
    >
      <Checkbox data-autofocus checked={written} onChange={setWritten}>
        {t("vault.create.written")}
      </Checkbox>
      <Problem work={work} />
    </DialogForm>
  );
}

// ---- unlocking ----

function HelloFailed({ go, goOn, close, work }: StepProps) {
  const { t } = useApp();
  const again = () =>
    work.run<HelloRefusal | null>(
      vaultCall("unlockWithHello", null),
      (refusal) => {
        if (refusal === null) return goOn();
        if (refusal === "cancelled") return close();
        if (refusal === "no_key") return go({ name: "recovery", why: "reset" });
        work.setError(t("vault.unlock.hello_failed"));
      },
      () => go({ name: "damaged" }),
    );
  return (
    <DialogForm
      title={t("vault.unlock.title")}
      text={t("vault.unlock.hello_failed")}
      onSubmit={again}
      aside={
        <Button variant="ghost" disabled={work.busy} onClick={() => go({ name: "recovery", why: "plain" })}>
          {t("vault.unlock.use_recovery")}
        </Button>
      }
      actions={
        <>
          <Cancel close={close} work={work} />
          <Submit work={work}>{t("vault.unlock.try_again")}</Submit>
        </>
      }
    />
  );
}

/** The 24 words, typed or read from the saved file, checked as they come. */
function useWords(work: Work) {
  const { t } = useApp();
  const [value, setValue] = useState("");
  const [note, setNote] = useState({ text: t("vault.recovery.count", { n: 0 }), danger: false });
  const [valid, setValid] = useState(false);
  const change = (text: string) => {
    work.setError(null);
    setValue(text);
    setValid(false);
    void vaultCall("checkRecovery", { text }).then((checked) => {
      if (!("ok" in checked)) return;
      const read = checked.ok;
      setValid(read.state === "valid");
      if (read.state === "unknown_word")
        setNote({ text: t("vault.recovery.unknown_word", { word: read.word }), danger: true });
      else if (read.state === "invalid") setNote({ text: t("vault.recovery.invalid"), danger: true });
      else setNote({ text: t("vault.recovery.count", { n: read.state === "valid" ? 24 : read.count }), danger: false });
    });
  };
  const openFile = () =>
    work.run(vaultCall("openRecovery", null), (read) => {
      if (read === "invalid") work.setError(t("vault.recovery.file_invalid"));
      else if (read) change(read.words);
    });
  const input = (
    <RecoveryInput
      value={value}
      note={work.error ? { text: work.error, danger: true } : note}
      onChange={change}
      openFile={
        <Button variant="ghost" compact disabled={work.busy} onClick={openFile}>
          {t("vault.recovery.open_file")}
        </Button>
      }
    />
  );
  return { value, valid, input };
}

function Recovery({ why, goOn, go, close, work }: StepProps & { why: "reset" | "not_set" | "plain" }) {
  const { t } = useApp();
  const words = useWords(work);
  const unlock = () =>
    work.run(
      vaultCall("unlock", { by: "recovery", secret: words.value }),
      (open) => (open ? goOn({ reset: why !== "plain" }) : close()),
      ({ code }) =>
        code === "wrong_recovery_key" ? work.setError(t("vault.recovery.wrong")) : go({ name: "damaged" }),
    );
  return (
    <DialogForm
      title={t("vault.recovery.unlock_title")}
      text={t(`vault.recovery.body_${why}`)}
      onSubmit={unlock}
      actions={
        <>
          <Button onClick={close}>{t("common.cancel")}</Button>
          <Submit work={work} ready={words.valid} busy={t("vault.unlocking")}>
            {t("vault.unlock.confirm")}
          </Submit>
        </>
      }
    >
      {words.input}
    </DialogForm>
  );
}

function Master({ goOn, go, close, work }: StepProps) {
  const { t } = useApp();
  const [password, setPassword] = useState("");
  const unlock = () =>
    work.run(
      vaultCall("unlock", { by: "password", secret: password }),
      (open) => (open ? goOn() : close()),
      ({ code }) => {
        if (code === "vault_damaged") return go({ name: "damaged" });
        if (code === "no_password") return go({ name: "recovery", why: "plain" });
        work.setError(t("vault.unlock.wrong"));
        reselect("password");
      },
    );
  return (
    <DialogForm
      title={t("vault.unlock.title")}
      onSubmit={unlock}
      actions={
        <>
          <Button onClick={close}>{t("common.cancel")}</Button>
          <Submit work={work} ready={password !== ""} busy={t("vault.unlocking")}>
            {t("vault.unlock.confirm")}
          </Submit>
        </>
      }
    >
      <Labelled label={t("vault.master")}>
        <SecretField
          data-autofocus
          name="password"
          label={t("vault.master")}
          value={password}
          invalid={work.error !== null}
          onChange={(e) => {
            work.setError(null);
            setPassword(e.target.value);
          }}
        />
      </Labelled>
      <Problem work={work} />
    </DialogForm>
  );
}

function Damaged({ close }: StepProps) {
  const { t } = useApp();
  return (
    <DialogForm
      title={t("vault.unlock.title")}
      text={t("vault.unlock.damaged")}
      onSubmit={close}
      actions={
        <Button type="submit" variant="primary" data-autofocus>
          {t("common.close")}
        </Button>
      }
    />
  );
}

// ---- ways in ----

function HelloSetup({ fresh, goOn, close, work }: StepProps & { fresh: boolean }) {
  const { t } = useApp();
  const [supported, setSupported] = useState(true);
  useEffect(() => {
    const look = () =>
      void vaultCall("helloSupported", null).then((answer) => "ok" in answer && setSupported(answer.ok));
    look();
    window.addEventListener("focus", look);
    return () => window.removeEventListener("focus", look);
  }, []);
  const setUp = () =>
    work.run<HelloRefusal | null>(vaultCall("setUpHello", null), (refusal) =>
      refusal ? work.setError(t("vault.hello_setup.failed")) : goOn(),
    );
  return (
    <DialogForm
      title={t(fresh ? "vault.hello_setup.title_new" : "vault.hello_setup.title")}
      text={t(supported ? "vault.hello_setup.body" : "vault.hello_setup.pin_needed")}
      onSubmit={supported ? setUp : () => void vaultCall("openSignInOptions", null)}
      actions={
        <>
          <Cancel close={close} work={work} label={t("vault.setup.later")} />
          <Submit work={work}>{t(supported ? "vault.hello_setup.confirm" : "vault.create.open_signin")}</Submit>
        </>
      }
    >
      <Problem work={work} />
    </DialogForm>
  );
}

function MasterSetup({ goOn, close, work }: StepProps) {
  const { t } = useApp();
  const password = useNewPassword();
  return (
    <DialogForm
      title={t("vault.master_setup.title")}
      text={t("vault.master_setup.body")}
      onSubmit={() => work.run(vaultCall("setPassword", { password: password.value }), () => goOn())}
      actions={
        <>
          <Cancel close={close} work={work} label={t("vault.setup.later")} />
          <Submit work={work} ready={password.ready}>
            {t("vault.master_setup.confirm")}
          </Submit>
        </>
      }
    >
      <NewSecret label={t("vault.master")} repeatLabel={t("vault.master_repeat")} {...password.fields} />
      <Problem work={work} />
    </DialogForm>
  );
}

function Change({ go, close, work }: StepProps) {
  const { t } = useApp();
  const [current, setCurrent] = useState("");
  const [wrong, setWrong] = useState(false);
  const next = useNewPassword();
  const change = () =>
    work.run(vaultCall("changePassword", { current, next: next.value }), close, ({ code }) => {
      if (code === "vault_damaged") return go({ name: "damaged" });
      if (code !== "wrong_password") return work.setError(t("error.save"));
      setWrong(true);
      reselect("current");
    });
  return (
    <DialogForm
      title={t("vault.change.title")}
      onSubmit={change}
      actions={
        <>
          <Cancel close={close} work={work} />
          <Submit work={work} ready={current !== "" && next.ready} busy={t("vault.changing")}>
            {t("vault.change.confirm")}
          </Submit>
        </>
      }
    >
      <Labelled label={t("vault.change.current")}>
        <SecretField
          name="current"
          label={t("vault.change.current")}
          value={current}
          invalid={wrong}
          onChange={(e) => {
            setWrong(false);
            setCurrent(e.target.value);
          }}
        />
      </Labelled>
      {wrong && <FieldNote tone="danger">{t("vault.unlock.wrong")}</FieldNote>}
      <NewSecret label={t("vault.change.new")} repeatLabel={t("vault.change.repeat")} {...next.fields} />
      <FieldNote>{t("vault.change.backups_note")}</FieldNote>
      <Problem work={work} />
    </DialogForm>
  );
}

// ---- entries that came with a backup ----

const FOREIGN = {
  passphrase: { body: "vault.foreign.body", label: "vault.foreign.placeholder", wrong: "vault.foreign.wrong" },
  recovery: {
    body: "vault.foreign.body_recovery",
    label: "vault.recovery.placeholder",
    wrong: "vault.foreign.wrong_recovery",
  },
  password: {
    body: "vault.foreign.body_master",
    label: "vault.foreign.placeholder_master",
    wrong: "vault.foreign.wrong_master",
  },
} as const;

/** One backup after the other, the oldest first. */
function Foreign(props: StepProps) {
  const { close } = props;
  const [keys, setKeys] = useState<ForeignKey[] | null>(null);
  const [at, setAt] = useState(0);
  useEffect(() => {
    void call("vault.foreignKeys", null).then((found) => setKeys("ok" in found ? found.ok : []));
  }, []);
  const key = keys?.[at];
  useEffect(() => {
    if (keys && !key) close();
  }, [keys, key, close]);
  if (!keys || !key) return null;
  return (
    <ForeignStep
      key={key.keyId}
      {...props}
      foreign={key}
      place={{ i: at + 1, n: keys.length }}
      onNext={() => setAt(at + 1)}
    />
  );
}

interface ForeignProps extends StepProps {
  foreign: ForeignKey;
  place: { i: number; n: number };
  onNext: () => void;
}

function ForeignStep({ foreign, place, onNext, close, work }: ForeignProps) {
  const { t, preferences } = useApp();
  const [by, setBy] = useState<ForeignWith>(() => foreignWith(foreign));
  const [typed, setTyped] = useState("");
  const words = useWords(work);
  /** Entries with a value that nothing opens. */
  const [damaged, setDamaged] = useState(0);
  const [deleting, setDeleting] = useState(false);
  const other = otherForeign(foreign, by);
  const n = damaged || foreign.entries;

  if (deleting) {
    return (
      <DialogForm
        key="delete"
        title={t("vault.foreign.delete_title", { n })}
        text={t("vault.foreign.delete_body")}
        onSubmit={() => work.run(vaultCall("deleteForeign", { keyId: foreign.keyId }), onNext)}
        actions={
          <>
            <Button data-autofocus disabled={work.busy} onClick={() => setDeleting(false)}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" variant="danger" disabled={work.busy}>
              {t("vault.foreign.delete_confirm")}
            </Button>
          </>
        }
      >
        <Problem work={work} />
      </DialogForm>
    );
  }
  const secret = by === "recovery" ? words.value : typed;
  const open = () =>
    work.run(
      vaultCall("openForeign", { keyId: foreign.keyId, by, secret }),
      (left) => (left === 0 ? onNext() : setDamaged(left)),
      ({ code }) => {
        const wrong = ["wrong_passphrase", "wrong_password", "wrong_recovery_key", "vault_damaged"].includes(code);
        work.setError(t(wrong ? FOREIGN[by].wrong : "error.save"));
        reselect("foreign");
      },
    );
  return (
    <DialogForm
      key="open"
      title={place.n > 1 ? t("vault.foreign.step", place) : t("vault.foreign.title")}
      text={t(FOREIGN[by].body, { n })}
      onSubmit={open}
      aside={
        <Button variant="ghost" disabled={work.busy} onClick={() => setDeleting(true)}>
          {t("vault.foreign.delete")}
        </Button>
      }
      actions={
        <>
          <Cancel close={damaged ? onNext : close} work={work} label={t("vault.foreign.skip")} />
          <Submit work={work} ready={by === "recovery" ? words.valid : typed !== ""} busy={t("vault.unlocking")}>
            {t("vault.unlock.confirm")}
          </Submit>
        </>
      }
    >
      <FieldNote>
        {t("vault.foreign.imported", { date: dateText(preferences.language, new Date(foreign.importedAt)) })}
      </FieldNote>
      {by === "recovery" ? (
        words.input
      ) : (
        <Labelled label={t(FOREIGN[by].label)}>
          <SecretField
            data-autofocus
            key={by}
            name="foreign"
            label={t(FOREIGN[by].label)}
            value={typed}
            invalid={work.error !== null}
            onChange={(e) => {
              work.setError(null);
              setTyped(e.target.value);
            }}
          />
        </Labelled>
      )}
      {by !== "recovery" && <Problem work={work} />}
      {damaged > 0 && !work.error && <FieldNote tone="danger">{t("vault.foreign.damaged", { n: damaged })}</FieldNote>}
      {other && (
        <div>
          <Button
            variant="ghost"
            compact
            disabled={work.busy}
            onClick={() => {
              work.setError(null);
              setTyped("");
              setBy(other);
            }}
          >
            {t(other === "recovery" ? "vault.foreign.use_recovery" : "vault.foreign.use_master")}
          </Button>
        </div>
      )}
    </DialogForm>
  );
}
