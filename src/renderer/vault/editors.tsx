/** The fields that edit an entry in place, and the dialogs beside them. */
import { type KeyboardEvent, useCallback, useEffect, useRef, useState } from "react";
import {
  CHAR_SETS,
  type CharSet,
  chosenSets,
  clampGenerator,
  DEFAULT_GENERATOR,
  type GeneratorOptions,
  generatorBits,
  generatorStrength,
  LENGTH,
  SEPARATORS,
  WORDS,
} from "../../core/vault/generator-options.ts";
import { FIELD_NAME_MAX, FIELD_VALUE_MAX, fieldNameProblem, type VaultEntry } from "../../core/vault/model.ts";
import type { EnvPreview } from "../../shared/vault.ts";
import { useApp } from "../context.ts";
import {
  Button,
  Checkbox,
  Dialog,
  DialogForm,
  FieldNote,
  FieldRow,
  Fields,
  Labelled,
  SecretField,
  Segmented,
  TextField,
} from "../design/index.ts";
import { vaultCall } from "./state.ts";

interface ValueEditorProps {
  label: string;
  value: string;
  placeholder?: string;
  max: number;
  /** What is wrong with it, or null once it is saved. */
  onSave: (value: string) => string | null | Promise<string | null>;
  /** How it was left: by a key, the keyboard then needs a place to go. */
  onClose: (by: "enter" | "escape" | "leaving") => void;
  /** Stays open, empty, for the next one. */
  another?: boolean;
}

/** A public value: Enter keeps it, Esc does not, and leaving the field keeps what is right. */
export function ValueEditor({ label, value: first, placeholder, max, onSave, onClose, another }: ValueEditorProps) {
  const [value, setValue] = useState(first);
  const [error, setError] = useState<string | null>(null);
  const over = useRef(false);
  const saving = useRef(false);
  /** How it was last asked to be saved: the field may be left while Enter still saves. */
  const by = useRef<"enter" | "leaving">("enter");
  const save = async (how: "enter" | "leaving") => {
    by.current = how;
    if (over.current || saving.current) return;
    if (value !== first && !(another && !value.trim())) {
      saving.current = true;
      const wrong = await onSave(value);
      saving.current = false;
      // Given up meanwhile.
      if (over.current) return;
      if (wrong) return setError(wrong);
      if (another && by.current === "enter") return setValue("");
    }
    over.current = true;
    onClose(by.current);
  };
  // A tab changed or closed by its key takes the field away without a blur, and so does the end of Acta.
  const go = useRef(() => {});
  go.current = () => {
    if (value !== first) void save("leaving");
  };
  useEffect(() => {
    const leaving = () => go.current();
    window.addEventListener("beforeunload", leaving);
    return () => {
      window.removeEventListener("beforeunload", leaving);
      leaving();
    };
  }, []);
  return (
    <>
      <TextField
        autoFocus
        aria-label={label}
        value={value}
        placeholder={placeholder}
        maxLength={max}
        invalid={error !== null}
        onFocus={(e) => e.target.select()}
        onChange={(e) => {
          setError(null);
          setValue(e.target.value);
        }}
        onBlur={() => void save("leaving")}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.nativeEvent.isComposing) void save("enter");
          else if (e.key === "Escape") {
            e.stopPropagation();
            over.current = true;
            onClose("escape");
          }
        }}
      />
      {error && <FieldNote tone="danger">{error}</FieldNote>}
    </>
  );
}

/** Where an editor starts, also when it changes its field under the person's hands. */
export const focus = (field: HTMLElement | null) => field?.focus();

interface SecretEditorProps {
  label: string;
  /** A password just made, which Save keeps. */
  made: string;
  /** The stored text of a note, corrected in place: the only value that comes here. */
  kept: string;
  placeholder?: string;
  /** Of several lines, as a key or a note is. */
  long: boolean;
  /** Typed in the open, as a note is. */
  readable: boolean;
  /** Present for a password Acta can make up. */
  onGenerate?: () => void;
  onSave: (value: string) => Promise<string | null>;
  onClose: () => void;
}

/** A sealed value: it starts empty and masked, but for a note, and only Save keeps it. */
export function SecretEditor(props: SecretEditorProps) {
  const { label, made, kept, placeholder, long, readable, onGenerate, onSave, onClose } = props;
  const { t } = useApp();
  const [value, setValue] = useState(made || kept);
  // A single line would lose the ends of the others.
  const [lines, setLines] = useState(long);
  const [shown, setShown] = useState(readable);
  const [error, setError] = useState<string | null>(null);
  /** Where the caret goes in the field of several lines that a paste opened. */
  const caret = useRef<number | null>(null);
  const start = useCallback((field: HTMLTextAreaElement | null) => {
    focus(field);
    if (field && caret.current !== null) field.setSelectionRange(caret.current, caret.current);
  }, []);
  const saving = useRef(false);
  const save = async () => {
    if (saving.current) return;
    if (value === kept) return onClose();
    saving.current = true;
    const wrong = await onSave(value);
    saving.current = false;
    if (wrong) setError(wrong);
    else onClose();
  };
  const change = (next: string) => {
    setError(null);
    setValue(next);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      onClose();
    } else if (e.key === "Enter" && !e.nativeEvent.isComposing && (!lines || e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      void save();
    }
  };
  return (
    <>
      {lines ? (
        <textarea
          ref={start}
          className="a-words-input"
          rows={5}
          spellCheck={false}
          autoComplete="off"
          aria-label={label}
          aria-invalid={error !== null || undefined}
          data-masked={!shown || undefined}
          value={value}
          onChange={(e) => change(e.target.value)}
          onKeyDown={onKeyDown}
        />
      ) : (
        <SecretField
          autoFocus
          label={label}
          placeholder={placeholder}
          value={value}
          invalid={error !== null}
          onChange={(e) => change(e.target.value)}
          onKeyDown={onKeyDown}
          onPaste={(e) => {
            const pasted = e.clipboardData.getData("text/plain");
            if (!/[\r\n]./s.test(pasted)) return;
            e.preventDefault();
            const { selectionStart, selectionEnd } = e.currentTarget;
            const before = value.slice(0, selectionStart ?? value.length) + pasted;
            // The field counts each end of line as one character.
            caret.current = before.replace(/\r\n/g, "\n").length;
            setLines(true);
            change(before + value.slice(selectionEnd ?? value.length));
          }}
        />
      )}
      {error && <FieldNote tone="danger">{error}</FieldNote>}
      <div className="a-field-line">
        <span>
          {lines && !readable && (
            <Checkbox checked={shown} onChange={setShown}>
              {t("vault.show_typing")}
            </Checkbox>
          )}
          {onGenerate && (
            <Button variant="ghost" compact onClick={onGenerate}>
              {t("vault.generate_ellipsis")}
            </Button>
          )}
        </span>
        <Button compact onClick={onClose}>
          {t("common.cancel")}
        </Button>
        <Button compact variant="primary" disabled={value === kept} onClick={() => void save()}>
          {t("common.save")}
        </Button>
      </div>
    </>
  );
}

const SET_LABELS: Record<CharSet, string> = { upper: "A-Z", lower: "a-z", digits: "0-9", symbols: "" };

/** Makes up a password. "Use" keeps it as the entry's. */
export function Generator({ onUse, onClose }: { onUse: (password: string) => void; onClose: () => void }) {
  const { t, preferences, setPreferences } = useApp();
  const options = preferences.vaultGenerator;
  const [password, setPassword] = useState("");
  const draw = useCallback((of: GeneratorOptions) => {
    void vaultCall("generate", of).then((made) => "ok" in made && setPassword(made.ok));
  }, []);
  // By content: each change of any preference makes the object anew.
  const drawn = JSON.stringify(options);
  useEffect(() => draw(JSON.parse(drawn)), [draw, drawn]);
  const set = (next: GeneratorOptions) => setPreferences({ vaultGenerator: clampGenerator(next) });
  const bits = generatorBits(options);
  const range = options.mode === "chars" ? LENGTH : WORDS;
  const size = options.mode === "chars" ? options.length : options.words;
  const sizeLabel = t(options.mode === "chars" ? "vault.gen.length" : "vault.gen.words");
  const resize = (n: number) => set(options.mode === "chars" ? { ...options, length: n } : { ...options, words: n });
  const separators = { hyphen: "-", dot: ".", space: t("vault.gen.space") } satisfies Record<
    keyof typeof SEPARATORS,
    string
  >;
  return (
    <Dialog label={t("vault.generate_ellipsis")} onClose={onClose}>
      <DialogForm
        title={t("vault.generate_ellipsis")}
        onSubmit={() => onUse(password)}
        aside={<Button onClick={() => draw(options)}>{t("vault.gen.another")}</Button>}
        actions={
          <>
            <Button onClick={onClose}>{t("common.cancel")}</Button>
            <Button type="submit" variant="primary" data-autofocus disabled={password === ""}>
              {t("vault.gen.use")}
            </Button>
          </>
        }
      >
        <output className="a-made">{password}</output>
        <FieldNote>
          {t("vault.gen.strength", { strength: t(`vault.gen.${generatorStrength(bits)}`), bits: Math.floor(bits) })}
        </FieldNote>
        <div>
          <Segmented
            label={t("vault.generate_ellipsis")}
            value={options.mode}
            options={[
              { value: "chars", label: t("vault.gen.chars") },
              { value: "words", label: t("vault.gen.words") },
            ]}
            onChange={(mode) =>
              set(mode === "chars" ? DEFAULT_GENERATOR : { mode, words: WORDS.start, separator: "hyphen" })
            }
          />
        </div>
        <Labelled label={t("common.pair", { label: sizeLabel, value: size })}>
          <input
            type="range"
            className="a-range"
            aria-label={sizeLabel}
            min={range.min}
            max={range.max}
            value={size}
            onChange={(e) => resize(Number(e.target.value))}
          />
        </Labelled>
        {options.mode === "chars" ? (
          (Object.keys(CHAR_SETS) as CharSet[]).map((name) => (
            <Checkbox
              key={name}
              checked={options.sets[name]}
              onChange={(on) => {
                const sets = { ...options.sets, [name]: on };
                // One set at least.
                if (chosenSets(sets).length > 0) set({ ...options, sets });
              }}
            >
              {SET_LABELS[name] || t("vault.gen.symbols")}
            </Checkbox>
          ))
        ) : (
          <Labelled label={t("vault.gen.separator")}>
            <div>
              <Segmented
                label={t("vault.gen.separator")}
                value={options.separator}
                options={(Object.keys(SEPARATORS) as (keyof typeof SEPARATORS)[]).map((value) => ({
                  value,
                  label: separators[value],
                }))}
                onChange={(separator) => set({ ...options, separator })}
              />
            </div>
          </Labelled>
        )}
      </DialogForm>
    </Dialog>
  );
}

interface FieldDialogProps {
  entry: VaultEntry;
  /** The field being renamed; otherwise a new one. */
  renamed?: { uuid: string; name: string };
  secret: boolean;
  unlocked: boolean;
  onSave: (field: { name: string; value: string; secret: boolean }) => Promise<string | null>;
  onClose: () => void;
}

/** "Add field", "Add variable" and "Rename field". */
export function FieldDialog({ entry, renamed, secret: first, unlocked, onSave, onClose }: FieldDialogProps) {
  const { t } = useApp();
  const [name, setName] = useState(renamed?.name ?? "");
  const [value, setValue] = useState("");
  const [secret, setSecret] = useState(first);
  const [error, setError] = useState<string | null>(null);
  // A lock takes with it the secret being typed.
  const was = useRef(unlocked);
  useEffect(() => {
    if (was.current && !unlocked && secret) setValue("");
    was.current = unlocked;
  }, [unlocked, secret]);
  const variable = entry.kind === "env";
  const problem = name.trim() ? fieldNameProblem(entry, name, renamed?.uuid) : null;
  const title = renamed
    ? t(variable ? "vault.rename_variable" : "vault.rename_field")
    : t(variable ? "vault.env.add" : "vault.field_add");
  const confirm = renamed ? t("common.save") : secret && !unlocked ? t("vault.field_add_unlock") : title;
  const saving = useRef(false);
  const saved = async () => {
    if (saving.current) return;
    saving.current = true;
    const wrong = await onSave({ name, value, secret }).finally(() => {
      saving.current = false;
    });
    if (wrong) setError(wrong);
  };
  return (
    <Dialog label={title} onClose={onClose}>
      <DialogForm
        title={title}
        onSubmit={() => void saved()}
        actions={
          <>
            <Button onClick={onClose}>{t("common.cancel")}</Button>
            <Button type="submit" variant="primary" disabled={!name.trim() || problem !== null}>
              {confirm}
            </Button>
          </>
        }
      >
        <Labelled label={t("vault.field_name")}>
          <TextField
            data-autofocus
            aria-label={t("vault.field_name")}
            placeholder={variable ? "API_KEY" : t("vault.field_name_placeholder")}
            maxLength={FIELD_NAME_MAX}
            value={name}
            invalid={problem !== null}
            onChange={(e) => setName(e.target.value)}
          />
        </Labelled>
        {problem && (
          <FieldNote tone="danger">
            {t(problem.problem === "builtin" ? "vault.field_name_builtin" : "vault.field_name_taken", {
              ref: problem.name,
            })}
          </FieldNote>
        )}
        {!renamed && (
          <Labelled label={t("vault.field_value")}>
            {secret ? (
              <SecretField label={t("vault.field_value")} value={value} onChange={(e) => setValue(e.target.value)} />
            ) : (
              <TextField
                aria-label={t("vault.field_value")}
                maxLength={FIELD_VALUE_MAX}
                value={value}
                onChange={(e) => setValue(e.target.value)}
              />
            )}
          </Labelled>
        )}
        {!renamed && !variable && (
          <Checkbox checked={secret} onChange={setSecret}>
            {t("vault.field_secret")}
          </Checkbox>
        )}
        {error && <FieldNote tone="danger">{error}</FieldNote>}
      </DialogForm>
    </Dialog>
  );
}

interface EnvDialogProps {
  preview: EnvPreview;
  /** Whether they were added. */
  onAdd: () => Promise<boolean>;
  /** Moves the file they came from to the trash. */
  onTrash: () => void;
  onClose: () => void;
}

/** What a `.env` holds: names and lengths, never a value. Then what becomes of the file. */
export function EnvDialog({ preview, onAdd, onTrash, onClose }: EnvDialogProps) {
  const { t } = useApp();
  const { variables, skipped, reserved, tooMany } = preview;
  const [added, setAdded] = useState(false);
  const adding = useRef(false);
  const add = async () => {
    if (adding.current) return;
    adding.current = true;
    if (await onAdd()) setAdded(true);
    adding.current = false;
  };
  const leftOut = (
    <>
      {skipped.length > 0 && (
        <FieldNote>{t("vault.env.skipped", { n: skipped.length, lines: skipped.join(", ") })}</FieldNote>
      )}
      {reserved.length > 0 && (
        <FieldNote>{t("vault.env.reserved", { n: reserved.length, names: reserved.join(", ") })}</FieldNote>
      )}
    </>
  );
  if (added && preview.source) {
    // The file is then the only one to have those.
    const keeps = skipped.length + reserved.length > 0;
    const done = t("vault.env.done", { n: preview.variables.length });
    return (
      <Dialog label={done} onClose={onClose}>
        <DialogForm
          title={done}
          text={t("vault.env.plain_warning", { file: preview.source.name })}
          onSubmit={onTrash}
          actions={
            <>
              <Button onClick={onClose} ref={keeps ? focus : undefined}>
                {t("vault.import.keep")}
              </Button>
              <Button type="submit" variant="primary" ref={keeps ? undefined : focus}>
                {t("vault.import.trash")}
              </Button>
            </>
          }
        >
          {leftOut}
        </DialogForm>
      </Dialog>
    );
  }
  const title = t("vault.env.preview_title", { n: variables.length });
  const some = variables.length > 0;
  return (
    <Dialog size="wide" label={title} onClose={onClose}>
      <DialogForm
        title={title}
        onSubmit={some ? () => void add() : onClose}
        actions={
          some ? (
            <>
              <Button onClick={onClose}>{t("common.cancel")}</Button>
              <Button type="submit" variant="primary" data-autofocus disabled={tooMany}>
                {t("vault.env.confirm")}
              </Button>
            </>
          ) : (
            <Button type="submit" variant="primary" data-autofocus>
              {t("common.close")}
            </Button>
          )
        }
      >
        {some && (
          <Fields>
            {variables.map(({ name, length, replaces }) => (
              <FieldRow key={name} label={name}>
                {length === 0 ? t("vault.env.empty_value") : t("vault.env.length", { n: length })}
                {replaces && `, ${t("vault.env.replaces")}`}
              </FieldRow>
            ))}
          </Fields>
        )}
        {leftOut}
        {tooMany && <FieldNote tone="danger">{t("vault.env.limit")}</FieldNote>}
      </DialogForm>
    </Dialog>
  );
}
