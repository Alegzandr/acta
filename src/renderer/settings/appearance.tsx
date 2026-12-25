/** Settings, "Appearance". */
import { Minus, Plus } from "lucide-react";
import { LANGUAGES, TERMINAL_TEXT_SIZES, TEXT_SIZES, THEMES } from "../../shared/preferences.ts";
import { zoomIn, zoomOut } from "../../shared/zoom.ts";
import { useKeys } from "../commands/hints.ts";
import { percent } from "../commands/registry.ts";
import { useApp } from "../context.ts";
import { Button, IconButton, Segmented, Setting, SettingsSection } from "../design/index.ts";
import { useMoves } from "../workbench/moves.ts";
import { zoom } from "../zoom.ts";

const LANGUAGE_NAMES = { en: "English", fr: "Français" };

export function AppearanceSettings() {
  const { t, preferences, setPreferences } = useApp();
  const { theme, language, textSize, terminalTextSize } = preferences;
  const { applied, limit } = zoom.use();
  const { reset } = useMoves();
  const keys = useKeys();
  const { min, max } = TERMINAL_TEXT_SIZES;
  const zoomTo = (next: number | undefined) => next !== undefined && setPreferences({ zoom: next });
  const sizeTerminal = (to: number) => setPreferences({ terminalTextSize: Math.min(max, Math.max(min, to)) });
  return (
    <SettingsSection id="appearance" title={t("settings.appearance")}>
      <Setting label={t("settings.theme")}>
        <Segmented
          label={t("settings.theme")}
          value={theme}
          options={THEMES.map((value) => ({ value, label: t(`settings.theme.${value}`) }))}
          onChange={(next) => setPreferences({ theme: next })}
        />
      </Setting>
      <Setting label={t("settings.language")} hint={t("settings.language.hint")}>
        <Segmented
          label={t("settings.language")}
          value={language}
          options={LANGUAGES.map((value) => ({ value, label: LANGUAGE_NAMES[value] }))}
          onChange={(next) => setPreferences({ language: next })}
        />
      </Setting>
      <Setting label={t("settings.zoom")} hint={t("settings.zoom.hint")}>
        <Stepper
          value={percent(t, applied)}
          less={{ label: t("cmd.zoom_out"), keys: keys("zoom.out"), disabled: zoomOut(applied) === undefined }}
          more={{ label: t("cmd.zoom_in"), keys: keys("zoom.in"), disabled: zoomIn(applied, limit) === undefined }}
          onStep={(by) => zoomTo(by > 0 ? zoomIn(applied, limit) : zoomOut(applied))}
        />
      </Setting>
      <Setting label={t("settings.text_size")} hint={t("settings.text_size.hint")}>
        <Segmented
          label={t("settings.text_size")}
          value={textSize}
          options={TEXT_SIZES.map((value) => ({ value, label: t(`settings.text_size.${value}`) }))}
          onChange={(next) => setPreferences({ textSize: next })}
        />
      </Setting>
      <Setting label={t("settings.terminal_size")}>
        <Stepper
          value={String(terminalTextSize)}
          less={{
            ...{ label: t("cmd.terminal_smaller"), keys: keys("terminal.smaller") },
            disabled: terminalTextSize <= min,
          }}
          more={{ label: t("cmd.terminal_larger"), keys: keys("terminal.larger"), disabled: terminalTextSize >= max }}
          onStep={(by) => sizeTerminal(terminalTextSize + by)}
        />
      </Setting>
      <Setting label={t("settings.layout")} hint={t("settings.layout.desc")}>
        <Button onClick={reset}>{t("cmd.layout_reset")}</Button>
      </Setting>
    </SettingsSection>
  );
}

type Step = { label: string; keys: string; disabled: boolean };

function Stepper(props: { value: string; less: Step; more: Step; onStep: (by: -1 | 1) => void }) {
  const { value, less, more, onStep } = props;
  // A button that turns off keeps the keyboard, so the last step does not lose it.
  const button = (icon: typeof Minus, by: -1 | 1, { label, keys, disabled }: Step) => (
    <IconButton
      {...{ icon, label, keys, compact: true, "aria-disabled": disabled }}
      onClick={() => !disabled && onStep(by)}
    />
  );
  return (
    <>
      {button(Minus, -1, less)}
      <output className="a-num" aria-live="polite">
        {value}
      </output>
      {button(Plus, 1, more)}
    </>
  );
}
