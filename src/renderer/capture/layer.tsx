import { useEffect, useRef, useState } from "react";
import { hasFiles } from "../attach/strip.tsx";
import { useApp } from "../context.ts";
import { call } from "../data.ts";
import { Dialog } from "../design/index.ts";
import { type Early, EarlyField } from "../editor.tsx";
import { type Places, useActiveProject, usePlaces } from "../places.ts";
import { useMenu } from "../vault/use-menu.tsx";
import { NoteForm } from "./note-form.tsx";
import { type Capture, capture, closeCapture } from "./open.ts";

/** Quick capture, over whatever is shown. Mounted once in the app. */
export function CaptureLayer() {
  const open = capture.use();
  const active = useActiveProject();
  // Without a project there is no inbox to write in.
  const nowhere = open !== null && active === null;
  useEffect(() => {
    if (nowhere) closeCapture();
  }, [nowhere]);
  return open && active !== null && <CaptureDialog open={open} active={active} />;
}

/** It takes the keyboard at once, and finds after where the note goes. */
function CaptureDialog({ open, active }: { open: Capture; active: number }) {
  const { t } = useApp();
  const early = useRef("");
  const [target, setTarget] = useState<Target | null>(null);
  // Where it was opened: what is shown under it may change.
  const start = useRef({ open, active, places: usePlaces() });
  useEffect(() => {
    let gone = false;
    const from = start.current;
    void targetOf(from.open, from.active, from.places).then((found) => {
      if (!gone) setTarget(found);
    });
    return () => {
      gone = true;
    };
  }, []);
  return (
    <Dialog size="palette" label={t("cmd.capture")} light onClose={() => early.current || closeCapture()}>
      {target ? (
        <CaptureForm {...target} early={early} />
      ) : (
        <EarlyField early={early} label={t("cmd.capture")} onCancel={closeCapture} />
      )}
    </Dialog>
  );
}

interface Target {
  projectId: number;
  /** The question whose answer it began as. */
  questionId: number | null;
  /** Whether it still is one. */
  linked: boolean;
}

const NOTE = "capture";
/** The project the note left open is for: it may be opened again from the page of another client. */
const PROJECT = "project";
/** The note that answers a question has a draft of its own. */
const ABOUT = /^about_(\d+)$/;
const about = (questionId: number) => `${NOTE}.about_${questionId}`;
/** Beside it, once the note was said not to answer it: the project it is for. Both go with the question when it is purged. */
const alone = (questionId: number) => `${NOTE}.alone_${questionId}`;

/** The question just answered, else the note left open, else the answer left open. */
async function targetOf({ answers }: Capture, active: number, places: Places): Promise<Target> {
  if (answers) {
    void call("drafts.set", { key: alone(answers.questionId), value: null });
    return { ...answers, linked: true };
  }
  const note = { projectId: active, questionId: null, linked: false };
  const left = await call("drafts.of", { place: NOTE });
  if (!("ok" in left)) return note;
  if (left.ok[""]?.trim() || hasFiles(NOTE)) {
    const own = Number(left.ok[PROJECT]);
    return places.tree(own) ? { ...note, projectId: own } : note;
  }
  // One closed without a word is not taken up again.
  const field = Object.keys(left.ok).find((one) => ABOUT.test(one) && left.ok[one]?.trim());
  if (!field) return note;
  const id = Number(ABOUT.exec(field)?.[1]);
  const question = await call("questions.question", { id });
  if (!("ok" in question)) return { ...note, questionId: id };
  const own = left.ok[`alone_${id}`];
  const projectId = own !== undefined && places.tree(Number(own)) ? Number(own) : question.ok.projectId;
  return { projectId, questionId: id, linked: own === undefined };
}

function CaptureForm({ projectId, questionId, linked, early }: Target & { early: Early }) {
  const { t } = useApp();
  const places = usePlaces();
  const [menu, openMenu] = useMenu();
  const [project, setProject] = useState(projectId);
  const [answers, setAnswers] = useState(linked ? questionId : null);
  const kept = useRef<number | null>(null);
  const keepProject = (id: number | null) => {
    if (kept.current === id) return;
    kept.current = id;
    const key = questionId === null ? `${NOTE}.${PROJECT}` : alone(questionId);
    void call("drafts.set", { key, value: id === null ? null : String(id) });
  };
  return (
    <>
      <NoteForm
        early={early}
        autoFocus
        minLines={4}
        projectId={project}
        draftKey={questionId === null ? NOTE : about(questionId)}
        answers={answers}
        onAnswers={() => {
          setAnswers(null);
          keepProject(project);
        }}
        onSaved={() => {
          kept.current = project;
          keepProject(null);
          closeCapture();
        }}
        onTyped={() => answers === null && keepProject(project)}
        onLeave={closeCapture}
        tools={
          <button
            type="button"
            className="a-palette-scope"
            disabled={places.trees.length < 2 || answers !== null}
            onClick={(e) =>
              openMenu(
                e.currentTarget,
                t("view.projects"),
                places.trees.map((tree) => ({
                  label: tree.project.title,
                  checked: tree.project.id === project,
                  run: () => {
                    setProject(tree.project.id);
                    keepProject(tree.project.id);
                  },
                })),
              )
            }
          >
            {places.title({ level: "project", id: project })}
          </button>
        }
      />
      {menu}
    </>
  );
}
