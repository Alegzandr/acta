import {
  Bot,
  CirclePlus,
  Copy,
  Ellipsis,
  Eye,
  FileText,
  History,
  KeyRound,
  Layers,
  Mail,
  MessageSquare,
  Mic,
  Paperclip,
  Pencil,
  Pin,
  Search,
  Server,
  UserRound,
} from "lucide-react";
import { useState } from "react";
import { Button, Filter, IconButton, Segmented, Switch, TextField } from "../components/controls";
import { UnreadDot } from "../components/marks";
import { Dialog } from "../components/overlay";
import { Fact, Item, PageHead } from "../components/page";
import { Sheet, TabStrip } from "../components/shell";
import { InboxPage } from "../screens/inbox";
import { Composer, FieldRow, Fields, ListGroup, ListPage, Reader, ReaderPage, ToolLine } from "../screens/list";
import { Setting, SettingsPage, SettingsSection } from "../screens/settings";
import { useStrings } from "../strings";

const nothing = () => {};

function NoteTools() {
  const t = useStrings();
  return (
    <>
      <IconButton icon={Paperclip} compact label={t("attach.button")} keys="Ctrl+Shift+A" />
      <IconButton icon={Mic} compact label={t("voice.button")} keys="Ctrl+Shift+Space" />
      <button type="button" className="a-chip">
        <UserRound strokeWidth={1.5} />
        {t("prop.report_to")}
      </button>
    </>
  );
}

export function SampleInbox() {
  const t = useStrings();
  const [filter, setFilter] = useState<"open" | "filed">("open");
  const [selected, setSelected] = useState("n1");
  const [query, setQuery] = useState("");
  return (
    <InboxPage
      head={
        <PageHead
          crumbs={[{ label: "Acta", onOpen: nothing }]}
          title={t("tree.inbox")}
          actions={
            <Button variant="primary" icon={Bot}>
              {t("inbox.file")}
            </Button>
          }
        />
      }
      composer={
        <Composer
          rows={2}
          placeholder={t("inbox.placeholder", { project: "Acta" })}
          onSubmit={nothing}
          tools={<NoteTools />}
          submit={<Button>{t("inbox.add")}</Button>}
        />
      }
      filter={filter}
      onFilter={setFilter}
      filters={<Filter label={t("prop.report_to")} clearLabel={t("filter.clear")} onOpen={nothing} onClear={nothing} />}
      selected={selected}
      onSelect={setSelected}
      notes={[
        {
          id: "n1",
          text: "Terminal should remember its width per project, not globally. Marie noticed it when switching between Acta and Atlas.",
          detail: "10 min ago · Report to Marie",
        },
        { id: "n2", text: "Idea: weekly digest of decisions across all topics.", detail: "Yesterday 18:42" },
        { id: "n3", text: "Ask the legal team whether the export file can leave the EU.", detail: "12 Dec" },
      ]}
      note={{
        body: (
          <p>
            Terminal should remember its width per project, not globally. Marie noticed it when switching between Acta
            and Atlas.
          </p>
        ),
        meta: <span>10 min ago · Report to Marie</span>,
        onEdit: nothing,
        onDelete: nothing,
      }}
      filing={{
        query,
        onQuery: setQuery,
        onFile: nothing,
        destinations: [
          { id: "topic", icon: CirclePlus, title: t("topic.new"), path: "Acta", keys: "T" },
          { id: "epic", icon: Layers, title: t("inbox.pick.new_epic"), path: "Acta" },
          {
            id: "in-epic",
            icon: CirclePlus,
            title: t("inbox.pick.in_epic", { path: "Terminal" }),
            path: "Acta / Terminal",
          },
          {
            id: "entry",
            icon: MessageSquare,
            title: t("inbox.pick.as_entry", { path: "Embed the terminal bound to the project" }),
            path: "Acta / Terminal",
          },
          {
            id: "entry-2",
            icon: MessageSquare,
            title: t("inbox.pick.as_entry", { path: "Terminal scrollback" }),
            path: "Acta / Terminal",
          },
        ],
      }}
    />
  );
}

function SampleReader() {
  const t = useStrings();
  return (
    <Reader
      title="Resize protocol"
      summary="How the grid reflows; read before touching it"
      actions={
        <>
          <IconButton icon={Pencil} label={t("common.edit")} keys="E" />
          <IconButton icon={History} label={t("common.history")} keys="H" />
          <IconButton icon={Ellipsis} label={t("common.more")} />
        </>
      }
      facts={
        <>
          <Fact icon={FileText} onEdit={nothing}>
            Document
          </Fact>
          <Fact label={t("prop.level")} onEdit={nothing}>
            Embed the terminal bound to the project
          </Fact>
          <Fact label="K-7">Updated 2 h ago by Claude Code</Fact>
        </>
      }
      outline={{
        current: "goals",
        onGo: nothing,
        headings: [
          { id: "goals", title: "Goals", depth: 0 },
          { id: "sequence", title: "Sequence", depth: 0 },
          { id: "budget", title: "Budget", depth: 1 },
          { id: "open", title: "What is left", depth: 0 },
        ],
      }}
    >
      <div className="a-prose" data-role="document">
        <h2>Goals</h2>
        <p>
          The grid must reflow on every resize without losing the scrollback position. Two cases matter, and both go
          through the same path so that a drag of the gutter costs one reflow a frame at most.
        </p>
        <ul>
          <li>Width shrinks: soft-wrapped lines rewrap, and the cursor keeps its logical position.</li>
          <li>
            Height shrinks: rows move into scrollback, see <a href="#k8">ConPTY minimum</a>.
          </li>
        </ul>
        <h2>Sequence</h2>
        <pre>
          <code>
            <span data-k="keyword">fn</span> <span data-k="function">resize</span>(&amp;
            <span data-k="keyword">mut</span> <span data-k="parameter">self</span>, cols:{" "}
            <span data-k="type">usize</span>, rows: <span data-k="type">usize</span>) {"{\n"}
            {"    "}
            <span data-k="comment">{"// The shell first: it answers with its own redraw."}</span>
            {"\n    self.pty."}
            <span data-k="function">resize</span>
            {"(cols, rows);\n    self.grid."}
            <span data-k="function">reflow</span>
            {"(cols, rows);\n}"}
          </code>
        </pre>
        <h3>Budget</h3>
        <table>
          <thead>
            <tr>
              <th>Step</th>
              <th>Owner</th>
              <th style={{ textAlign: "right" }}>Budget</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Measure</td>
              <td>view</td>
              <td style={{ textAlign: "right" }}>1 ms</td>
            </tr>
            <tr>
              <td>Reflow</td>
              <td>grid</td>
              <td style={{ textAlign: "right" }}>4 ms</td>
            </tr>
          </tbody>
        </table>
        <h2>What is left</h2>
        <blockquote>The last row is still cut under 12 rows.</blockquote>
      </div>
    </Reader>
  );
}

export function SampleDocument() {
  return (
    <ReaderPage>
      <SampleReader />
    </ReaderPage>
  );
}

export function SampleKnowledge() {
  const t = useStrings();
  const [kind, setKind] = useState<string | undefined>(undefined);
  return (
    <ListPage
      head={
        <PageHead
          crumbs={[{ label: "Acta", onOpen: nothing }]}
          title={t("tree.knowledge")}
          meta={`${t("count.documents", { n: 12 })}, ${t("count.memories", { n: 43 })}`}
        />
      }
      tools={
        <>
          <TextField icon={Search} placeholder={t("kb.search")} />
          <ToolLine>
            <Filter label={t("prop.level")} clearLabel={t("filter.clear")} onOpen={nothing} onClear={nothing} />
            <Filter
              label={t("prop.kind")}
              value={kind}
              clearLabel={t("filter.clear")}
              onOpen={() => setKind(t("kb.value.memories"))}
              onClear={() => setKind(undefined)}
            />
            <Filter label={t("filter.author")} clearLabel={t("filter.clear")} onOpen={nothing} onClear={nothing} />
          </ToolLine>
        </>
      }
      detail={<SampleReader />}
    >
      <ListGroup title="Acta" count={14} />
      <div className="a-items">
        <Item
          icon={FileText}
          text="Architecture"
          detail="Processes, storage and who owns what"
          end="Tue"
          onOpen={nothing}
        />
        <Item
          icon={Pin}
          text="Sample data"
          detail="Sample and test data uses the name Alexandre"
          end="Mon"
          onOpen={nothing}
        />
        <Item icon={Pin} text="Commit style" detail="Imperative subject, no trailers" end="Mon" onOpen={nothing} />
      </div>
      <ListGroup title="Terminal" count={6} />
      <div className="a-items">
        <Item
          icon={Pin}
          text="Shell detection"
          detail="Use COMSPEC on Windows, SHELL elsewhere"
          end={
            <>
              <UnreadDot label={t("tree.unread")} />
              11 Nov
            </>
          }
          onOpen={nothing}
        />
      </div>
      <ListGroup title="Embed the terminal bound to the project" count={3} />
      <div className="a-items">
        <Item
          selected
          icon={FileText}
          text="Resize protocol"
          detail="How the grid reflows; read before touching it"
          end="2 h ago"
          onOpen={nothing}
        />
        <Item icon={Pin} text="ConPTY minimum" detail="Needs Windows 10 1809 or later" end="Mon" onOpen={nothing} />
        <Item
          icon={Pin}
          text="One session per project"
          detail="Navigating never restarts the terminal"
          end="Tue"
          onOpen={nothing}
        />
      </div>
    </ListPage>
  );
}

export function SampleVault() {
  const t = useStrings();
  const reveal = (
    <>
      <IconButton icon={Eye} compact label={t("vault.reveal")} />
      <IconButton icon={Copy} compact label={t("vault.copy")} />
    </>
  );
  return (
    <ListPage
      head={
        <PageHead
          title={t("vault.title")}
          actions={
            <>
              <Button variant="ghost">{t("vault.lock")}</Button>
              <Button variant="primary">{t("vault.new")}</Button>
            </>
          }
        />
      }
      tools={<TextField icon={Search} placeholder={t("common.search")} />}
      detail={
        <Reader
          title="Orders database"
          facts={
            <>
              <Fact icon={Server}>{t("vault.kind.database")}</Fact>
              <Fact label={t("prop.level")} onEdit={nothing}>
                Atlas
              </Fact>
              <Fact label="V-12">Updated Mon by Alexandre</Fact>
            </>
          }
          actions={<IconButton icon={Ellipsis} label={t("common.more")} />}
        >
          <Fields>
            <FieldRow label="Host" mono actions={<IconButton icon={Copy} compact label={t("vault.copy")} />}>
              db.example.com:5432
            </FieldRow>
            <FieldRow label="User" mono actions={<IconButton icon={Copy} compact label={t("vault.copy")} />}>
              alexandre
            </FieldRow>
            <FieldRow label={t("vault.field.password")} mono actions={reveal}>
              ••••••••••••
            </FieldRow>
          </Fields>
          <div style={{ marginTop: 24 }}>
            <Setting
              label="Claude Code"
              hint="It uses this entry without ever seeing the password. Acta asks you first."
            >
              <Switch on label="Claude Code" onChange={nothing} />
            </Setting>
          </div>
        </Reader>
      }
    >
      <ListGroup title="Atlas" count={2} />
      <div className="a-items">
        <Item
          selected
          icon={Server}
          text="Orders database"
          detail="db.example.com"
          end={t("vault.kind.database")}
          onOpen={nothing}
        />
        <Item
          icon={KeyRound}
          text="Stripe test key"
          detail="Expires 12 Mar 2027"
          end={t("vault.kind.api_key")}
          onOpen={nothing}
        />
      </div>
      <ListGroup title="Acta" count={1} />
      <div className="a-items">
        <Item
          icon={KeyRound}
          text="GitHub"
          detail="alexandre@example.com"
          end={t("vault.kind.login")}
          onOpen={nothing}
        />
      </div>
    </ListPage>
  );
}

export function SampleContacts() {
  const t = useStrings();
  return (
    <ListPage
      head={<PageHead title={t("contacts.title")} actions={<Button variant="primary">{t("contacts.new")}</Button>} />}
      tools={<TextField icon={Search} placeholder={t("common.search")} />}
      detail={
        <Reader
          title="Marie"
          summary="Product lead, Atlas"
          actions={<IconButton icon={Ellipsis} label={t("common.more")} />}
        >
          <Fields>
            <FieldRow label={t("settings.profile.job_title")}>Product lead</FieldRow>
            <FieldRow label={t("prop.level")}>Acta</FieldRow>
          </Fields>
          <div className="a-items" style={{ marginTop: 24 }}>
            <Item
              icon={MessageSquare}
              text="Can we keep the v1 export format until March?"
              detail="Acta / Terminal"
              end="Overdue by 3 days"
              onOpen={nothing}
            />
            <Item
              icon={Mail}
              text="Embed the terminal bound to the project"
              detail={t("prop.report_to")}
              end="15 Jan"
              onOpen={nothing}
            />
          </div>
        </Reader>
      }
    >
      <ListGroup title="Acta" count={2} />
      <div className="a-items">
        <Item selected icon={UserRound} text="Marie" detail="Product lead, Atlas" end="4" onOpen={nothing} />
        <Item icon={UserRound} text="Legal team" detail="Answers on Tuesdays" end="2" onOpen={nothing} />
      </div>
    </ListPage>
  );
}

export function SampleSettings() {
  const t = useStrings();
  const [theme, setTheme] = useState("dark");
  const [resume, setResume] = useState(true);
  const names = ["appearance", "profile", "claude", "folders", "vault", "network", "data", "about"];
  const sections = names.map((id) => ({ id, title: t(`settings.${id}`) }));
  return (
    <SettingsPage
      head={<PageHead title={t("tree.settings")} />}
      sections={sections}
      current="appearance"
      onSection={nothing}
    >
      <SettingsSection id="appearance" title={t("settings.appearance")}>
        <Setting label={t("settings.theme")}>
          <Segmented
            label={t("settings.theme")}
            value={theme}
            onChange={setTheme}
            options={["system", "light", "dark"].map((value) => ({ value, label: t(`settings.theme.${value}`) }))}
          />
        </Setting>
        <Setting label={t("settings.language")} hint={t("settings.language.hint")}>
          <Button>English</Button>
        </Setting>
        <Setting label={t("settings.text_size")} hint={t("settings.text_size.hint")}>
          <Segmented
            label={t("settings.text_size")}
            value="default"
            onChange={nothing}
            options={["small", "default", "large"].map((value) => ({ value, label: t(`settings.text_size.${value}`) }))}
          />
        </Setting>
        <Setting label={t("settings.layout")} hint={t("settings.layout.desc")}>
          <Button>{t("cmd.layout_reset")}</Button>
        </Setting>
      </SettingsSection>
      <SettingsSection id="profile" title={t("settings.profile")} hint={t("settings.profile.hint")}>
        <Setting label={t("settings.profile.name")} hint={t("settings.profile.name_hint")}>
          <TextField defaultValue="Alexandre" />
        </Setting>
        <Setting label={t("settings.profile.job_title")}>
          <TextField defaultValue="Product designer" />
        </Setting>
      </SettingsSection>
      <SettingsSection id="claude" title={t("settings.claude")} hint={t("ready.hint")}>
        <Setting check="done" label={t("ready.claude")} hint={t("ready.claude.why")}>
          2.1.358
        </Setting>
        <Setting check="missing" label={t("ready.signin")} hint={t("ready.signin.why")}>
          <Button variant="primary">{t("ready.signin_button")}</Button>
        </Setting>
        <Setting check="done" label={t("ready.git")} hint={t("ready.git.why")}>
          2.43.0
        </Setting>
        <Setting label={t("settings.resume")}>
          <Switch on={resume} label={t("settings.resume")} onChange={setResume} />
        </Setting>
      </SettingsSection>
      <SettingsSection id="data" title={t("settings.data")}>
        <Setting label={t("settings.snapshots")} hint="11 snapshots, newest today, 09:12">
          <Button>{t("settings.restore")}</Button>
        </Setting>
      </SettingsSection>
    </SettingsPage>
  );
}

export function SampleTerminal() {
  return (
    <Sheet
      label="Terminal"
      strip={
        <TabStrip
          label="Terminal"
          active="claude"
          onSelect={nothing}
          onClose={nothing}
          tabs={[
            { id: "claude", title: "Claude 1", icon: Bot, view: true },
            { id: "chat", title: "Chat", icon: MessageSquare, view: true },
          ]}
        >
          <IconButton icon={CirclePlus} compact label="New Claude Code session here" />
          <IconButton icon={Ellipsis} compact label="More" />
        </TabStrip>
      }
    >
      <pre
        className="a-selectable"
        style={{
          flex: 1,
          padding: 12,
          background: "var(--terminal-bg)",
          color: "var(--terminal-fg)",
          font: "13px/17px var(--font-mono)",
          whiteSpace: "pre-wrap",
        }}
      >
        <span style={{ color: "var(--terminal-bright-black)" }}>{"~/dev/acta (main)\n\n"}</span>
        {"> fix the last row on resize\n\n"}
        <span style={{ color: "var(--terminal-cyan)" }}>{"● "}</span>
        {"The prompt line is counted twice in grid.reflow.\n  I am adding a test first.\n\n"}
        <span style={{ color: "var(--terminal-green)" }}>{"  + 14 "}</span>
        <span style={{ color: "var(--terminal-red)" }}>{"- 3 "}</span>
        {"src/terminal/grid.ts\n\n"}
        <span style={{ color: "var(--terminal-yellow)" }}>{"* Running tests (12s)\n"}</span>
      </pre>
    </Sheet>
  );
}

export function SampleCapture({ onClose }: { onClose: () => void }) {
  const t = useStrings();
  return (
    <Dialog size="palette" label={t("cmd.capture")} light onClose={onClose}>
      <Composer
        autoFocus
        placeholder={t("inbox.placeholder", { project: "Acta" })}
        onSubmit={onClose}
        tools={
          <>
            <span className="a-palette-scope">Acta</span>
            <NoteTools />
          </>
        }
        submit={
          <Button variant="primary" onClick={onClose}>
            {t("inbox.add")}
          </Button>
        }
      />
    </Dialog>
  );
}
