import { Clock, KeyRound } from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button, FieldNote, Icon, Labelled, SecretField, tip } from "../components/controls";
import { useStrings } from "../strings";

type NewSecretProps = {
  label: string;
  repeatLabel: string;
  value: string;
  repeat: string;
  /** Strength, or the two that differ; absent until something is typed. */
  note?: { text: string; tone?: "warning" | "danger" };
  onChange: (value: string) => void;
  onRepeat: (repeat: string) => void;
};

/** A new master password or passphrase, typed twice. */
export function NewSecret({ label, repeatLabel, value, repeat, note, onChange, onRepeat }: NewSecretProps) {
  return (
    <>
      <Labelled label={label}>
        <SecretField data-autofocus label={label} value={value} onChange={(e) => onChange(e.target.value)} />
      </Labelled>
      <Labelled label={repeatLabel}>
        <SecretField
          label={repeatLabel}
          value={repeat}
          invalid={note?.tone === "danger"}
          onChange={(e) => onRepeat(e.target.value)}
        />
      </Labelled>
      {note && <FieldNote tone={note.tone}>{note.text}</FieldNote>}
    </>
  );
}

/**
 * The recovery key, shown once. It cannot be selected: it never goes through
 * the clipboard. A screen reader still reads each word with its number.
 */
export function RecoveryWords({ words }: { words: string[] }) {
  return (
    <ol className="a-words" onContextMenu={(e) => e.preventDefault()}>
      {words.map((word, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: the place of a word is what it is, and a word can come twice
        <li key={i}>
          <span className="a-num">{i + 1}</span>
          {word}
        </li>
      ))}
    </ol>
  );
}

type RecoveryInputProps = {
  value: string;
  /** "17 of 24 words", or what is wrong. */
  note: { text: string; danger?: boolean };
  openFile: ReactNode;
  onChange: (value: string) => void;
};

/** Not masked: 24 words typed blind would only add mistakes. */
export function RecoveryInput({ value, note, openFile, onChange }: RecoveryInputProps) {
  const t = useStrings();
  return (
    <>
      <textarea
        data-autofocus
        className="a-words-input"
        rows={4}
        spellCheck={false}
        autoComplete="off"
        aria-label={t("vault.recovery.title")}
        aria-invalid={note.danger || undefined}
        placeholder={t("vault.recovery.placeholder")}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      <div className="a-words-foot">
        <FieldNote tone={note.danger ? "danger" : undefined}>{note.text}</FieldNote>
        {openFile}
      </div>
    </>
  );
}

export type VaultRequest = {
  id: string;
  /** Locked: the vault opens first. Late: Claude Code was told no. */
  state: "waiting" | "locked" | "late";
  message: string;
  /** The exact command, whole: one approves what one can read. */
  command?: string;
  /** Everything one answer covers. */
  detail?: string;
  /** "1:42" */
  left?: string;
  /** Requests of the same page behind this one. */
  more?: number;
};

type ApprovalBarProps = {
  request: VaultRequest;
  onAllow: () => void;
  /** One allows what one has read: a long command was scrolled to its end. */
  onRead?: () => void;
  /** Absent when each use is asked. */
  onAllowSession?: () => void;
  onDeny: () => void;
  onUnlock: () => void;
  onDismiss: () => void;
};

/**
 * Claude Code asks to use the vault. Docked under the page it works on: it
 * takes its height from the bottom and never the focus.
 */
export function ApprovalBar(props: ApprovalBarProps) {
  const { id, state } = props.request;
  // A new request starts over, with its own guard.
  return <Approval key={`${id} ${state}`} {...props} />;
}

const GUARD_MS = 600;

function Approval({ request, onAllow, onRead, onAllowSession, onDeny, onUnlock, onDismiss }: ApprovalBarProps) {
  const t = useStrings();
  // The second press of a double click must not allow what nobody has read.
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setArmed(true), GUARD_MS);
    return () => window.clearTimeout(timer);
  }, []);
  const { state, message, command, detail, left, more } = request;
  const [read, setRead] = useState(false);
  const box = useRef<HTMLPreElement>(null);
  const look = () => {
    const at = box.current;
    if (!at || at.scrollTop + at.clientHeight >= at.scrollHeight - 4) {
      setRead(true);
      onRead?.();
    }
  };
  // At each drawing: the bar may have become larger.
  useLayoutEffect(look);
  const canAllow = armed && read;
  return (
    <section className="a-approval" aria-label={t("vault.title")} data-state={state}>
      <span className="a-approval-mark">
        <Icon of={state === "late" ? Clock : KeyRound} />
      </span>
      <div className="a-approval-text" role="status">
        <p>{message}</p>
        {command && state !== "late" && (
          <pre className="a-approval-command" ref={box} onScroll={look} tabIndex={read ? undefined : 0}>
            {command}
          </pre>
        )}
        {detail && state !== "late" && <p className="a-approval-detail">{detail}</p>}
        {state === "waiting" && !read && <p className="a-approval-detail">{t("vault.req.read")}</p>}
        {state === "locked" && <p className="a-approval-detail">{t("vault.req.unlock_first")}</p>}
      </div>
      <div className="a-approval-end">
        {more ? <span {...tip(t("vault.req.more_tip"))}>{t("vault.req.more", { n: more })}</span> : null}
        {left && state !== "late" && (
          <span className="a-num" {...tip(t("vault.req.left_tip"))}>
            {left}
          </span>
        )}
        {state === "waiting" && (
          <>
            <Button variant="primary" compact disabled={!canAllow} onClick={onAllow}>
              {t("vault.allow")}
            </Button>
            {onAllowSession && (
              <Button compact disabled={!canAllow} onClick={onAllowSession}>
                {t("vault.allow_session")}
              </Button>
            )}
          </>
        )}
        {state === "locked" && (
          <Button variant="primary" compact onClick={onUnlock}>
            {t("vault.unlock_ellipsis")}
          </Button>
        )}
        {state === "late" ? (
          <Button variant="ghost" compact onClick={onDismiss}>
            {t("common.dismiss")}
          </Button>
        ) : (
          <Button variant="ghost" compact onClick={onDeny}>
            {t("vault.deny")}
          </Button>
        )}
      </div>
    </section>
  );
}
