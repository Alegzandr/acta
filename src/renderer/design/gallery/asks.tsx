import { Check, CircleDot, CircleHelp, Ellipsis, FileText, Inbox, Layers, MessageSquare, Pencil } from "lucide-react";
import { useState } from "react";
import { Button, IconButton, Segmented } from "../components/controls";
import { DueText } from "../components/marks";
import { Fact, Item, PageHead } from "../components/page";
import { FieldRow, Fields, ListGroup, ListPage, Reader, ToolLine } from "../screens/list";
import { FirstRun, GettingStarted } from "../screens/start";
import { useStrings } from "../strings";

const nothing = () => {};

export function SampleQuestions() {
  const t = useStrings();
  const [filter, setFilter] = useState("open");
  return (
    <ListPage
      head={<PageHead crumbs={[{ label: "Acta", onOpen: nothing }]} title={t("section.questions")} meta="7" />}
      tools={
        <ToolLine>
          <Segmented
            label={t("section.questions")}
            value={filter}
            onChange={setFilter}
            options={(["open", "overdue", "closed", "all"] as const).map((value) => ({
              value,
              label: t(`table.filter.${value}`),
              count: { open: 5, overdue: 2, closed: undefined, all: undefined }[value],
            }))}
          />
        </ToolLine>
      }
      detail={
        <Reader
          title="Can we keep the v1 export format until March?"
          facts={
            <>
              <Fact label={t("question.field.asked")} onEdit={nothing}>
                Marie
              </Fact>
              <Fact onEdit={nothing}>
                <DueText due={{ state: "late", text: t("due.overdue", { n: 3 }) }} />
              </Fact>
              <Fact icon={CircleDot} onEdit={nothing}>
                Encrypted backups
              </Fact>
            </>
          }
          actions={
            <>
              <Button variant="primary" icon={Check}>
                {t("question.mark_answered")}
              </Button>
              <IconButton icon={Pencil} label={t("common.edit")} keys="E" />
              <IconButton icon={Ellipsis} label={t("common.more")} />
            </>
          }
        >
          <div className="a-prose">
            <p>
              Her team reads version 1 files in two scripts. If they move by March, the reader can go with the next
              release.
            </p>
          </div>
        </Reader>
      }
    >
      <ListGroup title={t("questions.whole_project")} count={1} />
      <div className="a-items">
        <Item
          icon={CircleHelp}
          text="Do we keep a free tier on the website?"
          detail="Marie, by 28 Dec"
          onOpen={nothing}
        />
      </div>
      <ListGroup title="Storage / Encrypted backups" count={2} />
      <div className="a-items">
        <Item
          selected
          icon={CircleHelp}
          text="Can we keep the v1 export format until March?"
          wrap
          detail="Marie"
          end={<DueText due={{ state: "late", text: t("due.overdue", { n: 3 }) }} />}
          onOpen={nothing}
        />
        <Item
          icon={CircleHelp}
          text="May the export file leave the EU when a colleague works from abroad?"
          wrap
          detail="Legal team"
          end={<DueText due={{ state: "late", text: t("due.overdue", { n: 1 }) }} />}
          onOpen={nothing}
        />
      </div>
      <ListGroup title="Terminal / Embed the terminal" count={2} />
      <div className="a-items">
        <Item icon={CircleHelp} text="Which shells must work on day one?" detail="Marie, by 6 Jan" onOpen={nothing} />
        <Item icon={CircleHelp} text="Is 10,000 lines of scrollback enough?" detail="Alexandre" onOpen={nothing} />
      </div>
    </ListPage>
  );
}

export function SampleTrash() {
  const t = useStrings();
  const [selected, setSelected] = useState(["t1"]);
  const rows = [
    {
      id: "t1",
      day: "Today",
      icon: CircleDot,
      text: "Printing from the timeline",
      detail: "Core UI, by Alexandre",
      n: 30,
    },
    { id: "t2", day: "Today", icon: Inbox, text: "Try a denser tree", detail: "Acta, by Alexandre", n: 30 },
    { id: "t3", day: "Monday", icon: FileText, text: "Old resize notes", detail: "Terminal, by Claude Code", n: 27 },
    { id: "t4", day: "Monday", icon: Layers, text: "Website", detail: "Acta, by Alexandre", n: 27 },
    { id: "t5", day: "2 Dec", icon: MessageSquare, text: "Progress of 12 Nov", detail: "Naming, by Alexandre", n: 8 },
  ];
  return (
    <ListPage
      head={
        <PageHead
          title={t("tree.trash")}
          meta={t("trash.hint")}
          actions={<Button variant="ghost">{t("trash.empty_all")}</Button>}
        />
      }
      tools={
        <ToolLine
          end={
            <>
              <Button>{t("common.restore")}</Button>
              <Button variant="ghost">{t("trash.delete_selected")}</Button>
            </>
          }
        >
          <span className="a-quiet a-num">{t("trash.selected", { n: selected.length })}</span>
        </ToolLine>
      }
      detail={
        <Reader
          title="Printing from the timeline"
          facts={
            <>
              <Fact icon={CircleDot}>{t("status.active")}</Fact>
              <Fact>Core UI</Fact>
              <Fact>{t("trash.days", { n: 30 })}</Fact>
            </>
          }
          actions={<Button variant="primary">{t("common.restore")}</Button>}
        >
          <div className="a-prose">
            <p>A page layout for paper, without the chrome. Set aside: the export already prints well.</p>
          </div>
          <div style={{ marginTop: 24 }}>
            <Fields>
              <FieldRow label={t("section.timeline")}>{t("section.count.entries", { n: 4 })}</FieldRow>
              <FieldRow label={t("section.questions")}>1</FieldRow>
            </Fields>
          </div>
        </Reader>
      }
    >
      {["Today", "Monday", "2 Dec"].map((day) => (
        <section key={day}>
          <ListGroup title={day} />
          <div className="a-items">
            {rows
              .filter((row) => row.day === day)
              .map((row) => (
                <Item
                  key={row.id}
                  icon={row.icon}
                  text={row.text}
                  detail={row.detail}
                  end={t("trash.days", { n: row.n })}
                  selected={selected.includes(row.id)}
                  onOpen={() =>
                    setSelected((ids) => (ids.includes(row.id) ? ids.filter((id) => id !== row.id) : [...ids, row.id]))
                  }
                />
              ))}
          </div>
        </section>
      ))}
    </ListPage>
  );
}

export function SampleFirstRun() {
  const t = useStrings();
  return (
    <FirstRun
      keys="Ctrl O"
      onChoose={nothing}
      other={
        <>
          <Button variant="ghost">{t("firstrun.name")}</Button>
          <Button variant="ghost">{t("keyloss.import")}</Button>
        </>
      }
      then={[
        { title: t("firstrun.step1") },
        { title: t("firstrun.step2"), keys: "Ctrl N" },
        { title: t("firstrun.step3"), keys: "Ctrl Shift `" },
      ]}
    />
  );
}

export function SampleStart() {
  const t = useStrings();
  return (
    <GettingStarted
      steps={[
        { id: "claude", title: t("firstrun.step1"), done: true, onOpen: nothing },
        {
          id: "note",
          title: t("onboarding.capture"),
          hint: t("onboarding.triage"),
          keys: "Ctrl N",
          done: false,
          onOpen: nothing,
        },
        { id: "start", title: t("firstrun.step3"), keys: "Ctrl Shift `", done: false, onOpen: nothing },
      ]}
    />
  );
}
