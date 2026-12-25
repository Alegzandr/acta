import { Ellipsis, MessageSquare, Search, Signpost, UserRound } from "lucide-react";
import { useState } from "react";
import mark from "../../../../assets/icons/acta.png";
import {
  Button,
  Checkbox,
  FieldNote,
  IconButton,
  Labelled,
  SecretField,
  Segmented,
  Select,
  TextField,
} from "../components/controls";
import { Dialog, DialogForm } from "../components/overlay";
import { Fact, Item, PageHead, PageState, Region } from "../components/page";
import { Sheet } from "../components/shell";
import { BrowserView, ToolChoice, ToolExtension } from "../screens/browser";
import { ImportChanges, ImportTable, type PickRow, PickTree, UpdateWindow } from "../screens/exchange";
import { FieldRow, Fields } from "../screens/list";
import { KeyLoss } from "../screens/start";
import { DropZone, TranscriptOutcome, TranscriptPage, TranscriptRow } from "../screens/transcript";
import { ApprovalBar, NewSecret, RecoveryInput, RecoveryWords, type VaultRequest } from "../screens/vault";
import { useStrings } from "../strings";

const nothing = () => {};

const WORDS =
  "cobalt harvest mirror tunnel orchid safety pilot gravel lantern vivid ocean ticket marble fabric winter quote basil ladder spring ember copper ridge velvet anchor".split(
    " ",
  );

/** The dialogs, by name: `?dialog=create`. */
export function SampleDialog({ kind, onClose }: { kind: string; onClose: () => void }) {
  const t = useStrings();
  const cancel = <Button onClick={onClose}>{t("common.cancel")}</Button>;
  const go = (label: string, disabled?: boolean) => (
    <Button type="submit" variant="primary" disabled={disabled}>
      {label}
    </Button>
  );
  const parts: Record<string, () => React.ReactNode> = {
    create: () => <Create cancel={cancel} />,
    words: () => (
      <DialogForm
        title={t("vault.recovery.title")}
        text={t("vault.recovery.body")}
        aside={<Button>{t("vault.recovery.save")}</Button>}
        actions={
          <>
            {cancel}
            {go(t("vault.recovery.kept"))}
          </>
        }
      >
        <RecoveryWords words={WORDS} />
        <FieldNote>{t("vault.recovery.hint")}</FieldNote>
      </DialogForm>
    ),
    recover: () => <Recover cancel={cancel} />,
    backup: () => <Backup cancel={cancel} />,
    handover: () => <Handover cancel={cancel} />,
    import: () => (
      <DialogForm
        title={t("import.title", { file: "kitchen.acta-backup" })}
        actions={
          <>
            {cancel}
            {go(t("import.confirm"))}
          </>
        }
      >
        <Labelled label={t("import.into")}>
          <Select
            label={t("import.into")}
            value={t("import.into.own", { project: "Kitchen renovation" })}
            onOpen={nothing}
          />
        </Labelled>
        <ImportTable
          counts={[
            { kind: t("import.kind.epics"), created: 1, updated: 0, skipped: 2 },
            { kind: t("import.kind.topics"), created: 3, updated: 2, skipped: 14 },
            { kind: t("import.kind.entries"), created: 41, updated: 0, skipped: 120 },
          ]}
        />
        <p className="a-dialog-text">{t("import.safe")}</p>
        <ImportChanges
          changes={[
            { id: "E-4", title: "Plumbing", what: "new, 3 new entries" },
            { id: "T-31", title: "Choose the sink", status: "active", what: "new, 12 new entries, 1 new question" },
            { id: "T-9", title: "Move the gas line", status: "blocked", what: "now Blocked, current state updated" },
          ]}
          elsewhere={t("import.change.elsewhere", { changes: "1 new contact" })}
        />
      </DialogForm>
    ),
    passphrase: () => (
      <DialogForm
        title={t("import.title", { file: "kitchen.acta-backup" })}
        actions={
          <>
            {cancel}
            {go(t("import.open"))}
          </>
        }
      >
        <Labelled label={t("export.passphrase")}>
          <SecretField data-autofocus invalid label={t("export.passphrase")} defaultValue="wrong one" />
        </Labelled>
        <FieldNote tone="danger">{t("import.wrong_passphrase")}</FieldNote>
      </DialogForm>
    ),
    transcript: () => (
      <DialogForm
        title={t("transcript.add")}
        actions={
          <>
            {cancel}
            {go(t("transcript.add_button"), true)}
          </>
        }
      >
        <DropZone
          hint={t("transcript.drop_hint")}
          choose={t("transcript.choose_file")}
          onChoose={nothing}
          onDrop={nothing}
        />
        <Labelled label={t("transcript.title")}>
          <TextField aria-label={t("transcript.title")} />
        </Labelled>
        <Labelled label={t("transcript.date")}>
          <Select label={t("transcript.date")} value="24 Dec 2026" onOpen={nothing} />
        </Labelled>
        <Labelled label={t("transcript.people")}>
          <Select label={t("transcript.people")} value="Alexandre, Marie" onOpen={nothing} />
        </Labelled>
      </DialogForm>
    ),
  };
  return (
    <Dialog label={kind} onClose={onClose}>
      {parts[kind]?.()}
    </Dialog>
  );
}

function Create({ cancel }: { cancel: React.ReactNode }) {
  const t = useStrings();
  const [value, setValue] = useState("a long enough one");
  const [repeat, setRepeat] = useState("a long enough two");
  const differs = repeat.length >= value.length && repeat !== value;
  return (
    <DialogForm
      title={t("vault.create.title")}
      text={t("vault.create.body")}
      actions={
        <>
          {cancel}
          <Button type="submit" variant="primary" disabled={repeat !== value}>
            {t("vault.create.continue")}
          </Button>
        </>
      }
    >
      <NewSecret
        label={t("vault.master")}
        repeatLabel={t("vault.master_repeat")}
        value={value}
        repeat={repeat}
        onChange={setValue}
        onRepeat={setRepeat}
        note={differs ? { text: t("vault.master.mismatch"), tone: "danger" } : { text: t("vault.master.strong") }}
      />
    </DialogForm>
  );
}

function Recover({ cancel }: { cancel: React.ReactNode }) {
  const t = useStrings();
  const [value, setValue] = useState(WORDS.slice(0, 17).join(" "));
  return (
    <DialogForm
      title={t("vault.recovery.unlock_title")}
      text={t("vault.recovery.body_reset")}
      actions={
        <>
          {cancel}
          <Button type="submit" variant="primary" disabled>
            {t("vault.unlock.confirm")}
          </Button>
        </>
      }
    >
      <RecoveryInput
        value={value}
        onChange={setValue}
        note={{ text: t("vault.recovery.count", { n: value.split(/\s+/).filter(Boolean).length }) }}
        openFile={
          <Button variant="ghost" compact>
            {t("vault.recovery.open_file")}
          </Button>
        }
      />
    </DialogForm>
  );
}

function Backup({ cancel }: { cancel: React.ReactNode }) {
  const t = useStrings();
  const [scope, setScope] = useState("all");
  const [files, setFiles] = useState(true);
  return (
    <DialogForm
      title={t("export.title")}
      actions={
        <>
          {cancel}
          <Button type="submit" variant="primary" disabled>
            {t("export.choose")}
          </Button>
        </>
      }
    >
      <div>
        <Segmented
          label={t("export.title")}
          value={scope}
          onChange={setScope}
          options={[
            { value: "all", label: t("export.scope.all") },
            { value: "project", label: t("export.scope.project") },
          ]}
        />
      </div>
      <Checkbox checked={files} onChange={setFiles}>
        {t("export.include_files", { size: "32 MB" })}
      </Checkbox>
      <NewSecret
        label={t("export.passphrase")}
        repeatLabel={t("export.passphrase.repeat")}
        value=""
        repeat=""
        onChange={nothing}
        onRepeat={nothing}
      />
      <FieldNote>
        {t("export.passphrase.lost")} {t("export.vault_included")}
      </FieldNote>
    </DialogForm>
  );
}

const TOPICS: PickRow[] = [
  { id: "E-1", title: "Plumbing", checked: true },
  { id: "T-1", title: "Choose the sink", status: "active", inEpic: true, checked: true },
  { id: "T-2", title: "Move the gas line", status: "blocked", inEpic: true, checked: true },
  { id: "E-2", title: "Furniture", checked: "mixed" },
  { id: "T-3", title: "Worktop", status: "planned", inEpic: true, checked: true },
  { id: "T-4", title: "Old quotes", status: "done", inEpic: true, checked: false },
  { id: "T-5", title: "Budget", status: "active", checked: false },
];

function Handover({ cancel }: { cancel: React.ReactNode }) {
  const t = useStrings();
  const [rows, setRows] = useState(TOPICS);
  return (
    <DialogForm
      title={t("handover.title")}
      text={t("handover.body")}
      actions={
        <>
          {cancel}
          <Button type="submit" variant="primary" disabled>
            {t("handover.choose")}
          </Button>
        </>
      }
    >
      <PickTree
        label={t("handover.title")}
        rows={rows}
        onToggle={(id) =>
          setRows((all) => all.map((row) => (row.id === id ? { ...row, checked: row.checked !== true } : row)))
        }
      />
      <FieldNote>{t("handover.count", { n: rows.filter((r) => r.status && r.checked === true).length })}</FieldNote>
      <NewSecret
        label={t("export.passphrase")}
        repeatLabel={t("export.passphrase.repeat")}
        value=""
        repeat=""
        onChange={nothing}
        onRepeat={nothing}
      />
      <FieldNote>{t("handover.apart")}</FieldNote>
    </DialogForm>
  );
}

export function SampleApproval({ kind }: { kind: string }) {
  const t = useStrings();
  const who = { session: "Claude Code", record: "T-42" };
  const signin = t("vault.req.signin", { ...who, site: "github.com", title: "GitHub", id: "V-12" });
  const requests: Record<string, VaultRequest> = {
    signin: {
      id: "1",
      state: "waiting",
      message: signin,
      detail: t("vault.req.signin_detail", { browser: "Browser", fields: "username, password" }),
      left: "1:42",
      more: 1,
    },
    run: {
      id: "2",
      state: "waiting",
      message: t("vault.req.run", { ...who, title: "npm token", id: "V-15" }),
      command: "npm publish --access public --registry https://registry.npmjs.org",
      detail: t("vault.req.run_detail", { folder: "~/dev/acta", mapping: "NPM_TOKEN" }),
      left: "1:58",
    },
    locked: { id: "3", state: "locked", message: signin, left: "1:12" },
    late: {
      id: "4",
      state: "late",
      message: t("vault.req.timed_out", { ...who, use_phrase: "sign in to github.com" }),
    },
  };
  const request = requests[kind] ?? requests.signin;
  return (
    request && (
      <ApprovalBar
        request={request}
        onAllow={nothing}
        onAllowSession={kind === "run" ? undefined : nothing}
        onDeny={nothing}
        onUnlock={nothing}
        onDismiss={nothing}
      />
    )
  );
}

const SAID: [string, string | undefined, string][] = [
  ["0:04", "Alexandre", "Shall we start with the export format? Marie, you had a question about the scripts."],
  ["0:11", "Marie", "Yes. Two of our scripts still read version 1 files, and nobody has touched them since spring."],
  [
    "0:19",
    undefined,
    "We can move them, but not before the end of the quarter. So the question is whether the old reader can stay until March.",
  ],
  ["0:34", "Alexandre", "It can. It costs us one file and its tests."],
  ["0:41", undefined, "Then we decide it now: version 1 stays readable until the March release, and goes after."],
  ["0:52", "Marie", "Good. I will write it in the plan and tell the team."],
  ["1:03", "Alexandre", "Next, the terminal. Which shells must work on day one?"],
];

export function SampleTranscript({ processed }: { processed: boolean }) {
  const t = useStrings();
  return (
    <TranscriptPage
      head={
        <PageHead
          crumbs={["Acta", "Storage", "Encrypted backups"].map((label) => ({ label, onOpen: nothing }))}
          id="R-3"
          title="Weekly sync"
          actions={<IconButton icon={Ellipsis} label={t("common.more")} />}
          facts={
            <>
              <Fact onEdit={nothing}>22 Dec 2026</Fact>
              <Fact label={t("transcript.people")} onEdit={nothing}>
                Alexandre, Marie
              </Fact>
            </>
          }
        />
      }
      find={<TextField icon={Search} placeholder={t("viewer.find")} />}
      side={
        <>
          <TranscriptOutcome
            processed={processed ? t("transcript.processed", { when: "Monday" }) : undefined}
            hint={t("transcript.process_hint")}
            action={<Button variant="primary">{t("transcript.process")}</Button>}
          >
            <Item
              icon={Signpost}
              text="Version 1 stays readable until the March release"
              wrap
              end="T-12#14"
              onOpen={nothing}
            />
            <Item icon={MessageSquare} text="Which shells must work on day one?" wrap end="Q-7" onOpen={nothing} />
          </TranscriptOutcome>
          <Region title={t("common.details")}>
            <Fields>
              <FieldRow label="File">Weekly sync.vtt</FieldRow>
              <FieldRow label="Length">{t("transcript.lines", { n: 412 })}</FieldRow>
            </Fields>
          </Region>
        </>
      }
    >
      {SAID.map(([time, speaker, text], id) => (
        <TranscriptRow key={time} timed line={{ id, time, speaker, text }} />
      ))}
    </TranscriptPage>
  );
}

export function SampleBrowser() {
  const t = useStrings();
  return (
    <Sheet label="Browser">
      <BrowserView
        address="http://localhost:5173/"
        canBack
        canForward={false}
        onGo={async () => true}
        onBack={nothing}
        onForward={nothing}
        onReload={nothing}
        driver={{ stopped: false, onToggle: nothing }}
        more={
          <>
            <ToolExtension icon={null} title="Level up" badge="" enabled pressed={false} onPress={nothing} />
            <ToolChoice icon={UserRound} label={t("browser.profile")} text="Admin" onOpen={nothing} />
          </>
        }
        handoff={{ message: "sign in to the staging site", onDone: nothing }}
      >
        <PageState title={t("browser.idle.title")} text={t("browser.idle.body")} />
      </BrowserView>
    </Sheet>
  );
}

export function SampleKeyLoss() {
  const t = useStrings();
  return (
    <KeyLoss
      body={t("keyloss.body", { keychain: t("keychain.w") })}
      file="C:\Users\alexandre\AppData\Local\acta\data\acta.db"
      keptAs="acta-2026-12-24.db"
      snapshot={null}
      onSnapshot={nothing}
      onImport={nothing}
      onStartEmpty={nothing}
    />
  );
}

export function SampleUpdate() {
  return (
    <div style={{ width: 360, height: 132 }}>
      <UpdateWindow mark={mark} status="Downloading update…" progress={0.62} />
    </div>
  );
}
