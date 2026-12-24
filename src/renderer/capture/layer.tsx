import { useEffect, useState } from "react";
import { useApp } from "../context.ts";
import { call } from "../data.ts";
import { Dialog } from "../design/index.ts";
import { useActiveProject, usePlaces } from "../places.ts";
import { useMenu } from "../vault/use-menu.tsx";
import { NoteForm } from "./note-form.tsx";
import { type Capture, capture, closeCapture } from "./open.ts";

/** Quick capture, over whatever is shown. Mounted once in the app. */
export function CaptureLayer() {
  const open = capture.use();
  const active = useActiveProject();
  const [link, setLink] = useState<{ projectId: number; questionId: number | null } | null>(null);
  useEffect(() => {
    if (open && active === null) closeCapture();
    if (!open || active === null) return setLink(null);
    let gone = false;
    void linkOf(open).then((found) => {
      if (!gone) setLink(found ?? { projectId: active, questionId: null });
    });
    return () => {
      gone = true;
    };
  }, [open, active]);
  // Without a project there is no inbox to write in.
  if (!open || !link) return null;
  return <CaptureDialog {...link} />;
}

const ANSWERS = "capture.answers";

/** The question just answered, else the one a draft left open was about. */
async function linkOf({ answers }: Capture): Promise<{ projectId: number; questionId: number } | null> {
  if (answers) {
    void call("drafts.set", { key: ANSWERS, value: String(answers.questionId) });
    return answers;
  }
  const left = await call("drafts.of", { place: "capture" });
  if (!("ok" in left) || !left.ok.answers) return null;
  if (!left.ok[""]?.trim()) {
    // Closed without a word: the next note is about something else.
    void call("drafts.set", { key: ANSWERS, value: null });
    return null;
  }
  const question = await call("questions.question", { id: Number(left.ok.answers) });
  return "ok" in question ? { projectId: question.ok.projectId, questionId: question.ok.id } : null;
}

function CaptureDialog({ projectId, questionId }: { projectId: number; questionId: number | null }) {
  const { t } = useApp();
  const places = usePlaces();
  const [menu, openMenu] = useMenu();
  const [project, setProject] = useState(projectId);
  const [answers, setAnswers] = useState(questionId);
  const forget = () => {
    setAnswers(null);
    void call("drafts.set", { key: ANSWERS, value: null });
  };
  return (
    <Dialog size="palette" label={t("cmd.capture")} light onClose={closeCapture}>
      <NoteForm
        autoFocus
        minLines={4}
        projectId={project}
        draftKey="capture"
        answers={answers}
        onAnswers={forget}
        onSaved={() => {
          forget();
          closeCapture();
        }}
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
                  run: () => setProject(tree.project.id),
                })),
              )
            }
          >
            {places.title({ level: "project", id: project })}
          </button>
        }
      />
      {menu}
    </Dialog>
  );
}
