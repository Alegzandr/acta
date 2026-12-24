import { Component, type ReactNode } from "react";
import { translator } from "../shared/i18n/index.ts";
import type { Language } from "../shared/preferences.ts";
import { Button, PageState } from "./design/index.ts";

interface Props {
  language: Language;
  children: ReactNode;
}

/** In place of a blank window when drawing fails. What was typed is in the drafts. */
export class CrashScreen extends Component<Props, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override render() {
    if (!this.state.failed) return this.props.children;
    const t = translator(this.props.language);
    return (
      <PageState
        title={t("crash.title")}
        text={t("crash.text")}
        action={
          <Button variant="primary" onClick={() => location.reload()}>
            {t("common.try_again")}
          </Button>
        }
      />
    );
  }
}
