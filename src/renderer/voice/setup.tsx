/** The first use: what Acta would download for this computer, then the download itself. */
import { useEffect, useRef } from "react";
import { sizeText } from "../../shared/i18n/size.ts";
import {
  FREE_SPACE_MARGIN,
  MODEL_BYTES,
  MODEL_NAMES,
  MODELS,
  type ModelId,
  type VoiceState,
} from "../../shared/voice.ts";
import { useKeys } from "../commands/hints.ts";
import { useCommands } from "../commands/use-commands.ts";
import { useApp } from "../context.ts";
import { Button, Dialog, DialogForm, FieldNote, Progress } from "../design/index.ts";
import { dictation, lookAtVoice, setup, voice } from "./state.ts";
import { useShowVoiceSettings } from "./use-dictation.tsx";

/** What dictation shows over the app. Mounted once. */
export function VoiceLayer() {
  const open = setup.use();
  const showSettings = useShowVoiceSettings();
  dictation.views.use();
  useCommands({
    "dictate.stop": dictation.running ? { run: () => dictation.stop() } : undefined,
    "voice.settings": { run: showSettings },
  });
  return open ? <VoiceSetup onClose={() => setup.set(false)} /> : null;
}

export const failureText = (
  { t, preferences }: ReturnType<typeof useApp>,
  { model, why }: NonNullable<VoiceState["failed"]>,
  free: number | null,
): string => {
  const size = (bytes: number) => sizeText(preferences.language, bytes);
  if (why === "no_space") {
    return t("voice.setup.no_space", { size: size(MODEL_BYTES[model] + FREE_SPACE_MARGIN), free: size(free ?? 0) });
  }
  const reason = { offline: t("voice.download.offline"), mismatch: t("voice.download.mismatch"), failed: "" }[why];
  return t("voice.download.failed", { reason }).trim();
};

function VoiceSetup({ onClose }: { onClose(): void }) {
  const app = useApp();
  const { t, preferences, setPreferences } = app;
  const keys = useKeys();
  const showSettings = useShowVoiceSettings();
  const state = voice.use();
  useEffect(() => void lookAtVoice(true), []);
  const size = (bytes: number) => sizeText(preferences.language, bytes);

  const { download = null, failed = null, free = null, recommendation = null, models } = state ?? {};
  const chosen = preferences.voice.model;
  /** The one brought while this is open. */
  const brought = useRef<ModelId | null>(null);
  if (download) brought.current = download.model;
  const recommended = recommendation?.model ?? null;
  const there = MODELS.filter((id) => models?.[id] === "ready");
  const onDisk = recommended && there.includes(recommended) ? recommended : (there.at(-1) ?? null);
  const model = brought.current ?? chosen ?? onDisk ?? recommended;
  const fetch = (wanted: ModelId) => {
    setPreferences({ voice: { ...preferences.voice, engine: "whisper", model: wanted } });
    void window.acta.voice.download(wanted);
  };
  const dialog = (body: React.ReactNode, actions: React.ReactNode, text = t("voice.setup.body")) => (
    <Dialog label={t("voice.setup.title")} onClose={onClose}>
      <DialogForm title={t("voice.setup.title")} text={text} actions={actions}>
        {body}
      </DialogForm>
    </Dialog>
  );
  const close = (label: "common.close" | "common.cancel") => (
    <Button data-autofocus onClick={onClose}>
      {t(label)}
    </Button>
  );

  if (download) {
    const total = MODEL_BYTES[download.model];
    const done = download.done ?? total;
    const text =
      download.done === null
        ? t("voice.download.checking")
        : t("voice.download.bytes", { done: size(done), size: size(total) });
    return dialog(
      <div className="a-voice-progress">
        <Progress done={done} total={total} text={text} />
      </div>,
      <>
        <Button onClick={() => void window.acta.voice.cancelDownload()}>{t("voice.download.cancel")}</Button>
        <Button data-autofocus onClick={onClose}>
          {t("voice.download.hide")}
        </Button>
      </>,
      t("voice.download.progress_title", { model: MODEL_NAMES[download.model] }),
    );
  }
  if (brought.current && models?.[brought.current] === "ready") {
    return dialog(null, close("common.close"), t("voice.download.ready", { shortcut: keys("dictate") }));
  }
  if (recommendation?.model === null) {
    return dialog(
      <FieldNote tone="warning">{t("voice.setup.unavailable", { memory: size(state?.memory ?? 0) })}</FieldNote>,
      close("common.close"),
    );
  }
  if (model && models?.[model] === "ready") {
    const use = () => {
      brought.current = model;
      setPreferences({ voice: { ...preferences.voice, engine: "whisper", model } });
    };
    return dialog(
      <p className="a-voice-offer">
        <strong>Whisper {MODEL_NAMES[model]}</strong>
      </p>,
      <>
        {close("common.cancel")}
        <Button variant="primary" onClick={use}>
          {t("voice.model.use")}
        </Button>
      </>,
    );
  }
  const known = recommendation !== null && model !== null;
  const needed = known ? MODEL_BYTES[model] + FREE_SPACE_MARGIN : 0;
  const room = free === null || free >= needed;
  const gpu = recommendation?.by === "gpu" && preferences.voice.gpu;
  return dialog(
    known && (
      <>
        <p className="a-voice-offer">
          <strong>Whisper {MODEL_NAMES[model]}</strong>
          {t(gpu ? "voice.setup.gpu" : "voice.setup.cpu", { size: size(MODEL_BYTES[model]) })}
        </p>
        {failed && failed.why !== "no_space" && <FieldNote tone="danger">{failureText(app, failed, free)}</FieldNote>}
        {free !== null &&
          (room ? (
            <FieldNote>{t("voice.setup.free", { free: size(free) })}</FieldNote>
          ) : (
            <FieldNote tone="danger">{t("voice.setup.no_space", { size: size(needed), free: size(free) })}</FieldNote>
          ))}
        <button type="button" className="a-link-quiet a-voice-more" onClick={showSettings}>
          {t("voice.setup.more")}
        </button>
      </>
    ),
    <>
      {close("common.cancel")}
      <Button variant="primary" disabled={!known || !room} onClick={() => model && fetch(model)}>
        {failed ? t("common.retry") : t("voice.setup.download", { size: known ? size(MODEL_BYTES[model]) : "" })}
      </Button>
    </>,
  );
}
