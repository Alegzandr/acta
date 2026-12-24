/** What an editor needs to be dictated in: the microphone, what is said under it, and its keys. */
import { Mic, Square } from "lucide-react";
import {
  type FocusEvent,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";
import type { Key } from "../../shared/i18n/index.ts";
import { closeCapture } from "../capture/open.ts";
import { useKeys } from "../commands/hints.ts";
import { canonical, chordsOf } from "../commands/keys.ts";
import { commandOf, keysOf, percent } from "../commands/registry.ts";
import { isTyping, useCommands } from "../commands/use-commands.ts";
import { useApp } from "../context.ts";
import { Button, FieldNote, IconButton } from "../design/index.ts";
import { settingsSection } from "../pages/settings-section.ts";
import { type Field, IDLE, type Line, type View } from "./dictation.ts";
import type { Place } from "./insert.ts";
import { Level } from "./level.tsx";
import { dictation, downloaded, lookOnce, readiness, setup, voice } from "./state.ts";
import "./voice.css";

/** Said only once it lasts. */
const LASTS_MS = 400;

interface Options {
  /** The composer: the keys are for the focus inside. */
  box: RefObject<HTMLElement | null>;
  /** Null while the editor loads. */
  place(): Place | null;
  focus(): void;
}

export interface Dictated {
  /** For the box: the key that starts and stops, Esc, and the focus that leaves. */
  box: { onKeyDownCapture(e: KeyboardEvent): void; onBlur(e: FocusEvent): void };
  /** Among the tools of the composer. */
  button: ReactNode;
  /** Under the composer. */
  line: ReactNode;
  /** Before saving: once the last words are written. False when they were given up meanwhile. */
  finish(): Promise<boolean>;
  /** The text is given up, and what was still to be written with it. */
  drop(): void;
}

export function useShowVoiceSettings(): () => void {
  const { go } = useApp();
  return () => {
    closeCapture();
    setup.set(false);
    settingsSection.set("voice");
    go({ page: "settings" });
  };
}

export function useDictation(options: Options): Dictated {
  const { info, preferences } = useApp();
  const latest = useRef(options);
  latest.current = options;
  const [field] = useState<Field>(() => ({
    place: () => latest.current.place(),
    focus: () => latest.current.focus(),
  }));
  const view = dictation.views.use().get(field) ?? IDLE;
  const state = voice.use();
  const showSettings = useShowVoiceSettings();
  const { engine } = preferences.voice;
  const off = engine === "off";
  const mac = info.platform === "darwin";
  useEffect(() => {
    if (engine === "whisper") lookOnce();
  }, [engine]);
  useEffect(() => () => dictation.forget(field), [field]);

  const down = () => {
    if (off || view.phase === "writing") return;
    if (view.phase === "idle") {
      const ready = readiness(preferences, state);
      if (ready === "setup") return setup.set(true);
      if (ready === "downloading") return showSettings();
      field.focus();
    }
    dictation.down(field);
  };
  const toggle = () => {
    down();
    dictation.up();
  };
  useCommands(off ? {} : { dictate: { run: toggle, disabled: view.phase !== "idle" } }, options.box);

  const command = commandOf("dictate");
  const chords = command ? keysOf(command, mac).map((keys) => canonical(keys, mac)) : [];
  return {
    box: {
      onKeyDownCapture(e) {
        const { nativeEvent } = e;
        const pressed = !off && chordsOf(nativeEvent, mac).some((chord) => chords.includes(chord));
        const given = e.key === "Escape" && !nativeEvent.isComposing && dictation.drop(field);
        if (!pressed && !given) return;
        e.preventDefault();
        e.stopPropagation();
        if (pressed && !e.repeat) down();
      },
      onBlur: () => setTimeout(() => left(options.box.current) && dictation.leave(field)),
    },
    button: off ? null : <Microphone view={view} onDown={down} onToggle={toggle} />,
    line: view.line && <Under line={view.line} field={field} onRetry={toggle} />,
    finish: () => dictation.finish(field),
    drop: () => void dictation.drop(field),
  };
}

/** The focus is in another place of the window. Its menus and the palette give it back. */
function left(box: HTMLElement | null): boolean {
  const at = document.activeElement;
  if (!document.hasFocus() || !at) return false;
  if (at.closest(".a-menu") || at.closest("dialog")?.querySelector(".a-palette-input")) return false;
  return !(box?.contains(at) && isTyping(at));
}

function Microphone({ view, onDown, onToggle }: { view: View; onDown(): void; onToggle(): void }) {
  const { t, preferences } = useApp();
  const keys = useKeys();
  const state = voice.use();
  const { phase, since } = view;
  const on = phase === "starting" || phase === "listening";
  const ready = readiness(preferences, state);
  const tip = () => {
    if (on) return t("voice.stop");
    if (ready === "ready") return t("voice.button");
    if (ready === "setup" || !state?.download) return t("voice.button_setup");
    const { model, done } = state.download;
    return t("voice.button_downloading", { percent: percent(t, downloaded(model, done)) });
  };
  return (
    <span className="a-voice">
      <IconButton
        icon={on ? Square : Mic}
        compact
        label={tip()}
        {...(ready === "ready" && { keys: keys("dictate") })}
        {...(on && { pressed: true })}
        disabled={phase === "writing"}
        // The focus and the caret stay in the text.
        onPointerDown={(e) => {
          e.preventDefault();
          if (e.button === 0) onDown();
        }}
        onMouseDown={(e) => e.preventDefault()}
        // From the keyboard or a screen reader: a pointer was already answered.
        onClick={(e) => e.detail === 0 && onToggle()}
      />
      <span className="a-voice-said" role="status">
        {phase === "listening" ? t("voice.listening") : null}
        {phase === "starting" && <Lasting key="starting">{t("voice.starting")}</Lasting>}
        {phase === "writing" && <Lasting key="writing">{t("voice.writing")}</Lasting>}
      </span>
      {phase === "listening" && (
        <>
          <Level of={dictation.level} />
          <Elapsed since={since} />
        </>
      )}
    </span>
  );
}

function Lasting({ children }: { children: ReactNode }) {
  const [lasts, setLasts] = useState(false);
  useEffect(() => {
    const timer = setTimeout(setLasts, LASTS_MS, true);
    return () => clearTimeout(timer);
  }, []);
  return lasts && children;
}

/** "1:05". */
export const elapsed = (ms: number) => {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};

function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(performance.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <span className="a-voice-time a-num" aria-hidden>
      {elapsed(now - since)}
    </span>
  );
}

const SAYS: Record<Line, Key> = {
  blocked: "voice.error.blocked",
  no_device: "voice.error.no_device",
  device_lost: "voice.error.device_lost",
  model: "voice.error.model",
  engine: "voice.error.engine",
  nothing_heard: "voice.nothing_heard",
  silence: "voice.stopped_silence",
  limit: "voice.stopped_limit",
  slow: "voice.slow",
};
const ERRORS: Line[] = ["blocked", "no_device", "device_lost", "model", "engine"];

function Under({ line, field, onRetry }: { line: Line; field: Field; onRetry(): void }) {
  const { t, info, preferences } = useApp();
  const showSettings = useShowVoiceSettings();
  const { model } = preferences.voice;
  const action = (): { label: Key; run(): void } | null => {
    switch (line) {
      case "blocked":
        if (info.platform === "linux") return null;
        return {
          label: info.platform === "darwin" ? "voice.error.open_system_settings" : "voice.error.open_privacy",
          run: () => void window.acta.voice.openPrivacy(),
        };
      case "model":
        return {
          label: "voice.error.download_again",
          run() {
            dictation.clearLine(field);
            if (model) void window.acta.voice.download(model);
            setup.set(true);
          },
        };
      case "engine":
        return { label: "common.try_again", run: onRetry };
      case "silence":
      case "limit":
        return null;
      default:
        return { label: "voice.settings_link", run: showSettings };
    }
  };
  const next = action();
  return (
    <div className="a-voice-line">
      <FieldNote {...(ERRORS.includes(line) && { tone: "danger" as const })}>{t(SAYS[line])}</FieldNote>
      {next && (
        <Button variant="ghost" compact onClick={next.run}>
          {t(next.label)}
        </Button>
      )}
    </div>
  );
}
