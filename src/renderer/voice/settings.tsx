/** Settings, "Voice": the engine, its models, the language and the microphone. All of it applies at once. */
import { Check, Ellipsis } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Key } from "../../shared/i18n/index.ts";
import { sizeText } from "../../shared/i18n/size.ts";
import { MODEL_BYTES, MODEL_NAMES, MODELS, type ModelId, SPOKEN, type VoicePreferences } from "../../shared/voice.ts";
import { useKeys } from "../commands/hints.ts";
import { percent } from "../commands/registry.ts";
import { useApp } from "../context.ts";
import {
  Button,
  Confirm,
  FieldNote,
  Icon,
  IconButton,
  Kbd,
  Progress,
  Select,
  Setting,
  SettingsSection,
  Switch,
} from "../design/index.ts";
import { store } from "../store.ts";
import { useMenu } from "../vault/use-menu.tsx";
import { Level } from "./level.tsx";
import { type InputDevice, type Microphone, microphones, openMicrophone } from "./microphone.ts";
import { failureText } from "./setup.tsx";
import { dictation, downloaded, lookAtVoice, setup, voice } from "./state.ts";
import "./voice.css";

const SPOKEN_NAMES: Record<(typeof SPOKEN)[number], Key> = {
  detect: "voice.language.auto",
  en: "voice.language.en",
  fr: "voice.language.fr",
};
const HINTS: Record<ModelId, Key> = {
  tiny: "voice.model.tiny_hint",
  base: "voice.model.base_hint",
  small: "voice.model.small_hint",
  "large-turbo": "voice.model.turbo_hint",
};

export function VoiceSettings() {
  const app = useApp();
  const { t, preferences, setPreferences } = app;
  const { language, voice: chosen } = preferences;
  const keys = useKeys();
  const state = voice.use();
  dictation.views.use();
  const [menu, openMenu] = useMenu();
  const [deleting, setDeleting] = useState<ModelId | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => void lookAtVoice(true), []);

  const change = (patch: Partial<VoicePreferences>) =>
    setPreferences((shown) => ({ voice: { ...shown.voice, ...patch } }));
  const size = (bytes: number) => sizeText(language, bytes);
  const engine = (id: "whisper" | "off") => t(`voice.engine.${id}`);
  const on = chosen.engine === "whisper";
  const recommended = state?.recommendation?.model ?? null;
  const used = MODELS.filter((model) => state?.models[model] === "ready").reduce((sum, m) => sum + MODEL_BYTES[m], 0);

  const askToDelete = (model: ModelId) => {
    const inUse = dictation.running !== null;
    setBusy(inUse);
    if (!inUse) setDeleting(model);
  };
  const modelState = (model: ModelId) => {
    const download = state?.download;
    if (download?.model === model) {
      const at = downloaded(model, download.done);
      return (
        <>
          <Progress done={at} total={100} text={percent(t, at)} />
          <Button variant="ghost" compact onClick={() => void window.acta.voice.cancelDownload()}>
            {t("common.cancel")}
          </Button>
        </>
      );
    }
    if (state?.models[model] !== "ready") {
      return (
        <Button
          variant="ghost"
          compact
          disabled={!state || Boolean(download)}
          onClick={() => void window.acta.voice.download(model)}
        >
          {t("voice.model.download")}
        </Button>
      );
    }
    return (
      <>
        {chosen.model === model ? (
          <>
            <Icon of={Check} size={14} />
            {t("voice.model.in_use")}
          </>
        ) : (
          <Button variant="ghost" compact onClick={() => change({ model, engine: "whisper" })}>
            {t("voice.model.use")}
          </Button>
        )}
        <IconButton
          icon={Ellipsis}
          compact
          label={t("voice.model.delete")}
          aria-haspopup="menu"
          onClick={(e) =>
            openMenu(e.currentTarget, `Whisper ${MODEL_NAMES[model]}`, [
              { label: t("voice.model.delete"), danger: true, run: () => askToDelete(model) },
            ])
          }
        />
      </>
    );
  };

  return (
    <SettingsSection id="voice" title={t("voice.settings.title")}>
      <Setting label={t("voice.settings.engine")} hint={t("voice.settings.engine_hint")}>
        <Select
          label={t("voice.settings.engine")}
          value={chosen.engine === null ? t("voice.button_setup") : engine(chosen.engine)}
          onOpen={(at) =>
            openMenu(at, t("voice.settings.engine"), [
              {
                label: engine("whisper"),
                checked: on,
                run: () => {
                  // The first use says what it downloads.
                  if (!chosen.model) setup.set(true);
                  else change({ engine: "whisper" });
                },
              },
              {
                label: engine("off"),
                checked: chosen.engine === "off",
                run: () => {
                  dictation.stop();
                  change({ engine: "off" });
                },
              },
            ])
          }
        />
      </Setting>
      <Setting
        label={t("voice.settings.model")}
        hint={
          recommended &&
          t(state?.recommendation?.by === "gpu" ? "voice.settings.model_hint_gpu" : "voice.settings.model_hint", {
            model: MODEL_NAMES[recommended],
          })
        }
      />
      {MODELS.map((model) => (
        <Setting
          key={model}
          label={MODEL_NAMES[model]}
          hint={
            <>
              {model === recommended && `${t("voice.model.recommended")} · `}
              {t(HINTS[model], { size: size(MODEL_BYTES[model]) })}
            </>
          }
        >
          <span className="a-voice-model">{modelState(model)}</span>
        </Setting>
      ))}
      {state?.failed && <FieldNote tone="danger">{failureText(app, state.failed, state.free)}</FieldNote>}
      {busy && <FieldNote tone="warning">{t("voice.model.busy")}</FieldNote>}
      {state && (
        <Setting
          label={used > 0 ? t("voice.models.used", { size: size(used) }) : t("voice.models.none")}
          hint={t("voice.models.where", { path: state.folder, free: size(state.free ?? 0) })}
        >
          {used > 0 && (
            <Button variant="ghost" compact onClick={() => void window.acta.voice.showModels()}>
              {t("attach.show_in_folder")}
            </Button>
          )}
        </Setting>
      )}
      {state?.gpu && (
        <Setting label={t("voice.settings.gpu")} hint={t("voice.settings.gpu_hint")}>
          <Switch on={chosen.gpu} label={t("voice.settings.gpu")} onChange={(gpu) => change({ gpu })} />
        </Setting>
      )}
      <Setting label={t("voice.settings.language")} hint={t("voice.settings.language_hint")}>
        <Select
          label={t("voice.settings.language")}
          value={t(SPOKEN_NAMES[chosen.language])}
          onOpen={(at) =>
            openMenu(
              at,
              t("voice.settings.language"),
              SPOKEN.map((id) => ({
                label: t(SPOKEN_NAMES[id]),
                checked: id === chosen.language,
                run: () => change({ language: id }),
              })),
            )
          }
        />
      </Setting>
      {on && <MicrophoneRow openMenu={openMenu} menuOpen={menu !== null} />}
      <Setting label={t("voice.settings.shortcut")} hint={t("voice.settings.shortcut_hint")}>
        <Kbd keys={keys("dictate")} />
      </Setting>
      {menu}
      {deleting && (
        <Confirm
          danger
          title={t("voice.model.delete_title", { model: MODEL_NAMES[deleting] })}
          text={t("voice.model.delete_body", { size: size(MODEL_BYTES[deleting]) })}
          confirmLabel={t("common.delete")}
          cancelLabel={t("common.cancel")}
          onConfirm={() => {
            void window.acta.voice.deleteModel(deleting).then((done) => setBusy(!done));
            setDeleting(null);
          }}
          onClose={() => setDeleting(null)}
        />
      )}
    </SettingsSection>
  );
}

const LEFT_MS = 700;

interface RowProps {
  openMenu: ReturnType<typeof useMenu>[1];
  menuOpen: boolean;
}

/** Its level shows only while one is at this row: Settings being open never opens the microphone. */
function MicrophoneRow({ openMenu, menuOpen }: RowProps) {
  const { t } = useApp();
  const device = voice.use()?.microphone ?? null;
  const [devices, setDevices] = useState<InputDevice[]>([]);
  const [level] = useState(() => store(0));
  const [here, setHere] = useState({ pointer: false, focus: false });
  const chose = useRef(false);
  const taking = dictation.running !== null;
  useEffect(() => {
    const list = () => void microphones().then(setDevices);
    list();
    navigator.mediaDevices.addEventListener("devicechange", list);
    return () => navigator.mediaDevices.removeEventListener("devicechange", list);
  }, []);
  if (!menuOpen) chose.current = false;
  const live = (here.pointer || here.focus || (menuOpen && chose.current)) && !taking;
  useEffect(() => {
    if (!live) return;
    let open: Microphone | null = null;
    let gone = false;
    const opening = window.acta.voice
      .allowed()
      .then((allowed) =>
        allowed && !gone
          ? openMicrophone(device, { phrase: () => {}, stopped: () => {}, level: level.set }, { levelOnly: true })
          : null,
      )
      .then((opened) => {
        open = opened;
        if (gone) opened?.discard();
      })
      .catch(() => {});
    return () => {
      gone = true;
      // A pointer that only passes over the menu's edge does not close it.
      setTimeout(() => open?.discard(), LEFT_MS);
      void opening.then(() => level.set(0));
    };
  }, [live, device, level]);
  const name = devices.find(({ id }) => id === device)?.name ?? t("voice.settings.microphone_default");
  const choose = (id: string | null) => () => void window.acta.voice.setMicrophone(id);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: only tells that one is there
    <div
      className="a-voice-microphone"
      onPointerEnter={() => setHere((at) => ({ ...at, pointer: true }))}
      onPointerLeave={() => setHere((at) => ({ ...at, pointer: false }))}
      onFocus={() => setHere((at) => ({ ...at, focus: true }))}
      onBlur={() => setHere((at) => ({ ...at, focus: false }))}
    >
      <Setting label={t("voice.settings.microphone")}>
        <span className="a-voice-model">
          <Level of={level} />
          <Select
            label={t("voice.settings.microphone")}
            value={name}
            onOpen={(at) => {
              chose.current = true;
              openMenu(at, t("voice.settings.microphone"), [
                { label: t("voice.settings.microphone_default"), checked: device === null, run: choose(null) },
                ...devices.map(({ id, name }) => ({ label: name, checked: id === device, run: choose(id) })),
              ]);
            }}
          />
        </span>
      </Setting>
    </div>
  );
}
