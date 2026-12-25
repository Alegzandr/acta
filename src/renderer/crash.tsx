import { Component, type ReactNode } from "react";
import { translator } from "../shared/i18n/index.ts";
import type { Language } from "../shared/preferences.ts";
import { Button } from "./design/index.ts";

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
    const t = translator((document.documentElement.lang || this.props.language) as Language);
    return (
      <main className="a-first">
        <div className="a-first-column">
          <h1 className="a-title">{t("crash.title")}</h1>
          <p className="a-first-text">{t("crash.text")}</p>
          <div className="a-first-actions">
            <Button variant="primary" onClick={() => location.reload()} autoFocus>
              {t("common.try_again")}
            </Button>
          </div>
        </div>
      </main>
    );
  }
}
