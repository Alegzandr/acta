/** Adds a Chrome extension: where it is, then what it may do, for the user to say yes. */
import { useState } from "react";
import {
  EXTENSIONS_MAX,
  type FindProblem,
  type Found,
  type FoundExtension,
  LEVEL_UP,
  storeId,
} from "../../shared/browser-setup.ts";
import { useApp } from "../context.ts";
import { Button, Dialog, DialogForm, ExtensionIcon, FieldNote, Labelled, TextField } from "../design/index.ts";
import { setup } from "../web/setup.ts";
import { accessText } from "./extension-text.ts";

const LEVEL_UP_NAME = "Level up for Dynamics CRM/Power Apps";

export function AddExtension({ onClose }: { onClose: () => void }) {
  const { t, toast } = useApp();
  const { extensions } = setup.use();
  const [typed, setTyped] = useState("");
  const [problem, setProblem] = useState<FindProblem | null>(null);
  const [finding, setFinding] = useState(false);
  const [found, setFound] = useState<FoundExtension | null>(null);

  const look = async (from: Promise<Found | null>) => {
    setFinding(true);
    setProblem(null);
    const answer = await from;
    setFinding(false);
    if (!answer) return;
    if ("problem" in answer) setProblem(answer.problem);
    else setFound(answer.found);
  };
  const find = (address: string) => {
    if (storeId(address) === null) setProblem("address");
    else void look(window.acta.browser.find(address));
  };
  const install = async ({ token, name }: FoundExtension) => {
    onClose();
    const done = await window.acta.browser.install(token);
    if (done) toast(t("extension.installed", { name }));
    else toast(t("extension.install.not_done"), "error");
  };

  const title = found ? t("extension.install.title", { name: found.name }) : t("extension.add.title");
  return (
    <Dialog label={title} onClose={onClose}>
      {found ? (
        <DialogForm
          key="consent"
          title={title}
          onSubmit={() => void install(found)}
          actions={
            <>
              <Button data-autofocus onClick={onClose}>
                {t("common.cancel")}
              </Button>
              <Button type="submit" variant="primary">
                {t("extension.install")}
              </Button>
            </>
          }
        >
          <Consent found={found} />
        </DialogForm>
      ) : (
        <DialogForm
          key="address"
          title={title}
          onSubmit={() => find(typed)}
          aside={
            <Button variant="ghost" disabled={finding} onClick={() => void look(window.acta.browser.findFile())}>
              {t("extension.from_file")}
            </Button>
          }
          actions={
            <>
              <Button onClick={onClose}>{t("common.cancel")}</Button>
              <Button type="submit" variant="primary" disabled={finding || !typed.trim()}>
                {t(finding ? "extension.finding" : "extension.find")}
              </Button>
            </>
          }
        >
          <Labelled label={t("extension.address")}>
            <TextField
              data-autofocus
              aria-label={t("extension.address")}
              placeholder="https://chromewebstore.google.com/detail/…"
              invalid={problem !== null}
              value={typed}
              onChange={(e) => {
                setTyped(e.target.value);
                setProblem(null);
              }}
            />
            {problem ? (
              <FieldNote>{t(`extension.problem.${problem}`, { n: EXTENSIONS_MAX })}</FieldNote>
            ) : (
              <p className="a-dialog-text">{t("extension.address.hint")}</p>
            )}
          </Labelled>
          {!extensions.some(({ id }) => id === LEVEL_UP) && (
            <Labelled label={t("extension.suggested")}>
              <span>
                <Button disabled={finding} onClick={() => find(LEVEL_UP)}>
                  {LEVEL_UP_NAME}
                </Button>
              </span>
            </Labelled>
          )}
        </DialogForm>
      )}
    </Dialog>
  );
}

function Consent({ found: { icon, version, access, missing, replaces } }: { found: FoundExtension }) {
  const { t, preferences } = useApp();
  const list = (words: string[]) => new Intl.ListFormat(preferences.language).format(words);
  return (
    <>
      <p className="a-dialog-text a-extension-version">
        <ExtensionIcon icon={icon} />
        {t("extension.version", { version })}
        {replaces && `. ${t("extension.install.replaces", { version: replaces })}`}
      </p>
      <p>{accessText(t, access, list)}</p>
      <p>{t("extension.access.never")}</p>
      {missing.length > 0 && <p className="a-dialog-text">{t("extension.missing", { list: list(missing) })}</p>}
    </>
  );
}
