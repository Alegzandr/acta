/** Ready for the agents: the rows, in Settings and on the first run, and what asks before an install. */
import { useEffect, useRef, useState } from "react";
import { commandText } from "../../core/prereqs/commands.ts";
import type { Tool } from "../../core/prereqs/tools.ts";
import { busyTool, NOTHING_CHECKED, type ReadyState } from "../../shared/ready.ts";
import { useApp } from "../context.ts";
import { Button, CodeBox, Dialog, DialogForm, Setting, tip } from "../design/index.ts";
import { select } from "../sessions.ts";
import { store } from "../store.ts";
import { focusView } from "../workbench/focus.ts";
import { type Asked, confirmation, type ReadyAct, type ReadyButton, type ReadyView, readyRows } from "./ready-model.ts";

export const ready = store<ReadyState>(NOTHING_CHECKED);
window.acta.ready.onChanged(ready.set);
void window.acta.ready.state().then((state) => state && ready.set(state));

const asked = store<Asked | null>(null);

/** The rows as they are now. Each second while an install runs. */
export function useReadyRows(firstRun: boolean): ReadyView[] {
  const { t, info, preferences } = useApp();
  const state = ready.use();
  const [now, setNow] = useState(Date.now);
  const running = busyTool(state) !== null;
  useEffect(() => {
    if (!running) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [running]);
  return readyRows(t, state, {
    ...{ agents: preferences.providers, windows: info.platform === "win32", firstRun, now },
  });
}

/** Says once that Acta updated Claude Code under a session that is open. */
export function UpdatedNotice() {
  const { t, toast } = useApp();
  const { updated } = ready.use();
  const said = useRef<string | null>(null);
  useEffect(() => {
    if (!updated || said.current === updated) return;
    said.current = updated;
    toast(t("ready.claude_updated", { version: updated }));
  }, [updated, t, toast]);
  return null;
}

/** Looks again when the block is shown, and when the window has the focus back. */
export function useReadyChecks(): void {
  useEffect(() => {
    const check = () => void window.acta.ready.check(true);
    check();
    window.addEventListener("focus", check);
    return () => window.removeEventListener("focus", check);
  }, []);
}

export function ReadyRows({ rows }: { rows: ReadyView[] }) {
  const { jobs } = ready.use();
  const [open, setOpen] = useState<Tool | null>(null);
  const act = (what: ReadyAct) => (what.do === "log" ? setOpen(what.tool) : run(what));
  return rows.map(({ row, name, why, mark, state, stateTip, buttons, reason, instead }) => {
    const log = open !== null && open === row ? jobs[open]?.log : undefined;
    const below = (reason || instead || log) && (
      <>
        {reason && <p>{reason}</p>}
        {instead && <RowButton button={instead} onAct={act} />}
        {log && <InstallLog lines={log} onHide={() => setOpen(null)} />}
      </>
    );
    return (
      <Setting
        key={row}
        check={mark === "attention" ? "missing" : mark}
        label={name}
        hint={why}
        below={below || undefined}
      >
        {state && (
          <span className="a-num" {...(stateTip && tip(stateTip))}>
            {state}
          </span>
        )}
        {buttons
          .filter((button) => !(log && button.act.do === "log"))
          .map((button) => (
            <RowButton key={button.label} button={button} onAct={act} />
          ))}
      </Setting>
    );
  });
}

function RowButton({ button, onAct }: { button: ReadyButton; onAct: (act: ReadyAct) => void }) {
  const { label, variant, disabled } = button;
  const hint = disabled ?? button.tip;
  return (
    <Button
      variant={variant}
      aria-disabled={disabled !== undefined}
      onClick={() => disabled === undefined && onAct(button.act)}
      {...(hint && tip(hint))}
    >
      {label}
    </Button>
  );
}

function InstallLog({ lines, onHide }: { lines: string[]; onHide: () => void }) {
  const { t } = useApp();
  return (
    <>
      <CodeBox label={t("ready.show_log")} text={lines.join("\n")} follow />
      <CopyButton label={t("ready.copy_log")} text={lines.join("\n")} />
      <Button variant="ghost" onClick={onHide}>
        {t("ready.hide_log")}
      </Button>
    </>
  );
}

function CopyButton({ label, text }: { label: string; text: string }) {
  const { t, toast } = useApp();
  const copy = async () => {
    await window.acta.copyText(text);
    toast(t("common.copied"));
  };
  return (
    <Button variant="ghost" onClick={() => void copy()}>
      {label}
    </Button>
  );
}

/** Asks before anything is installed, with the exact command. */
export function ReadyDialog() {
  const ask = asked.use();
  return ask && <ConfirmInstall ask={ask} />;
}

function ConfirmInstall({ ask }: { ask: Asked }) {
  const { t } = useApp();
  const { manager } = ready.use();
  const { title, lines, confirm } = confirmation(t, ask, manager);
  const command = commandText(ask.plan);
  const close = () => asked.set(null);
  const install = async () => {
    close();
    const session = await window.acta.ready.install(ask.tool, command);
    if (ask.plan.runsIn === "terminal") showSession(session);
  };
  return (
    <Dialog label={title} onClose={close}>
      <DialogForm
        title={title}
        onSubmit={() => confirm && void install()}
        aside={<CopyButton label={t("ready.copy_command")} text={command} />}
        actions={
          <>
            <Button onClick={close} data-autofocus>
              {t(confirm ? "common.cancel" : "common.close")}
            </Button>
            {confirm && (
              <Button type="submit" variant="primary">
                {confirm}
              </Button>
            )}
          </>
        }
      >
        {lines.length > 0 && <p className="a-dialog-text">{lines.join(" ")}</p>}
        <CodeBox label={t("ready.dialog.command")} text={command} />
      </DialogForm>
    </Dialog>
  );
}

function run(act: Exclude<ReadyAct, { do: "log" }>): void {
  switch (act.do) {
    case "confirm":
      asked.set(act.ask);
      return;
    case "download":
      void window.acta.openLink(act.page);
      return;
    case "sign_in":
      void window.acta.ready.signIn(act.agent).then(showSession);
      return;
    case "terminal":
      showSession(act.session);
      return;
    case "check":
      void window.acta.ready.check(false);
  }
}

/** Null at the limit: the sessions to close are the ones to show. */
function showSession(key: string | null): void {
  focusView("free_claude");
  if (key) select(null, key);
}
