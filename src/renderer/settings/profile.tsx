/** Settings, "Profile": what Claude Code sees of who writes. */
import type { Profile } from "../../core/model.ts";
import { act } from "../act.ts";
import { useApp } from "../context.ts";
import { Setting, SettingsSection } from "../design/index.ts";
import { KeptField } from "./kept-field.tsx";

const NAME_MAX = 80;

export function ProfileSettings({ profile }: { profile: Profile }) {
  const app = useApp();
  const { t } = app;
  // Only the field typed in: both may be on their way.
  const save = async (patch: Partial<Profile>) => {
    await act(app, "people.updateProfile", patch);
    return null;
  };
  return (
    <SettingsSection id="profile" title={t("settings.profile")} hint={t("settings.profile.hint")}>
      <Setting label={t("settings.profile.name")} hint={t("settings.profile.name_hint")}>
        <KeptField
          id="settings-profile-name"
          label={t("settings.profile.name")}
          value={profile.name ?? ""}
          max={NAME_MAX}
          save={(name) => save({ name: name || null })}
        />
      </Setting>
      <Setting label={t("settings.profile.job_title")}>
        <KeptField
          id="settings-profile-job"
          label={t("settings.profile.job_title")}
          value={profile.jobTitle ?? ""}
          max={NAME_MAX}
          save={(jobTitle) => save({ jobTitle: jobTitle || null })}
        />
      </Setting>
    </SettingsSection>
  );
}
