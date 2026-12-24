//! A task ticked in a text at rest (docs/design/components-editor.md 5,
//! Toggling a task): one byte of the stored text changes, as an edit by the
//! human and one step of undo. The text on screen may be older than the
//! stored one: the task is found again by its line, or nothing changes and
//! a toast says so.

use std::rc::Rc;

use acta_core::markdown::{self, Toggled};
use acta_core::model::{Author, EntryId, KbId, NoteId, Owner, ProjectId, QuestionId};
use acta_core::store::{EpicPatch, KbEdit, KbUpdate, ProjectPatch, Store, TopicPatch};
use gpui::{App, Entity, Window};

use crate::i18n::{Key, text};
use crate::markdown_view::{OnTask, TaskClick};
use crate::settings;
use crate::workspace::{Toast, ToastKind, Undo, Workspace, WorkspaceEvent, WriteError};

/// Whose text a view shows.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum TaskText {
    Description(Owner),
    State(Owner),
    Entry(EntryId),
    Note(NoteId),
    Answer(QuestionId),
    Kb(KbId),
}

/// What a click on a task of `what` does, for
/// [`crate::markdown_view::MarkdownView::tasks`]. `line` is the line of the
/// whole text the view's own starts at.
pub(crate) fn on_task(
    ws: &Entity<Workspace>,
    project: Option<ProjectId>,
    what: TaskText,
    line: usize,
) -> OnTask {
    let ws = ws.clone();
    Rc::new(move |click: &TaskClick, _: &mut Window, cx: &mut App| {
        let click = TaskClick {
            line: line + click.line,
            ..click.clone()
        };
        toggle(&ws, project, what, click, cx);
    })
}

fn toggle(
    ws: &Entity<Workspace>,
    project: Option<ProjectId>,
    what: TaskText,
    click: TaskClick,
    cx: &mut App,
) {
    ws.update(cx, |ws, cx| {
        let task = ws.write_undoable(cx, project, None, move |store| {
            Ok((write(store, what, &click)?, ()))
        });
        cx.spawn(async move |ws, cx| {
            if task.await == Err(WriteError::Stale) {
                let _ = ws.update(cx, |_, cx| {
                    let message = text(settings::locale(cx), Key::MdToggleStale);
                    cx.emit(WorkspaceEvent::Toast(Toast {
                        message,
                        kind: ToastKind::Done,
                        action: None,
                    }));
                });
            }
        })
        .detach();
    });
}

/// Writes the task's new state into the stored text; the step that puts the
/// text back.
fn write(store: &mut Store, what: TaskText, click: &TaskClick) -> acta_core::Result<Undo> {
    let me = Author::Human;
    let apply = |text: &str| -> acta_core::Result<(String, Toggled)> {
        markdown::toggle_task(text, click.line, &click.was, click.checked)
            .ok_or(acta_core::Error::StaleRevision { current: 0 })
    };
    Ok(match what {
        TaskText::Description(owner) | TaskText::State(owner) => {
            let state = matches!(what, TaskText::State(_));
            let back = field(store, owner, state)?;
            let (now, _) = apply(&back)?;
            set_field(store, owner, state, now)?;
            Undo::Text {
                owner,
                state,
                back,
                expect: field(store, owner, state)?,
            }
        }
        TaskText::Entry(id) => {
            let entry = store.entry(id)?;
            let (now, _) = apply(&entry.text)?;
            store.update_entry(id, &now, entry.kind, me)?;
            let after = store.entry(id)?;
            Undo::Entry {
                id,
                back: (entry.text, entry.kind),
                expect: (after.text, after.kind),
            }
        }
        TaskText::Note(id) => {
            let back = store.note(id)?.text;
            let (now, _) = apply(&back)?;
            store.update_note(id, &now, me)?;
            Undo::Note {
                id,
                back,
                expect: store.note(id)?.text,
            }
        }
        TaskText::Answer(id) => {
            let back = store.question(id)?;
            let mut after = back.clone();
            after.answer = Some(apply(back.answer.as_deref().unwrap_or_default())?.0);
            store.put_question(&after, me)?;
            Undo::Question {
                back: Box::new(back),
                expect: Box::new(store.question(id)?),
            }
        }
        TaskText::Kb(id) => {
            let entry = store.kb_entry(id)?;
            let (body, toggled) = apply(&entry.body)?;
            let expect = store.kb_update(
                id,
                KbUpdate {
                    expected_rev: Some(entry.rev),
                    title: None,
                    summary: None,
                    edit: KbEdit::Task { body, toggled },
                },
                me,
            )?;
            store.kb_recheck(id, me)?;
            Undo::KbRevision {
                id,
                back: entry.rev,
                expect,
            }
        }
    })
}

/// A page's description, or its current state.
pub(crate) fn field(store: &Store, owner: Owner, state: bool) -> acta_core::Result<String> {
    Ok(match (owner, state) {
        (Owner::Topic(id), true) => store.topic(id)?.state,
        (Owner::Topic(id), false) => store.topic(id)?.description,
        (Owner::Epic(id), true) => store.epic(id)?.state,
        (Owner::Epic(id), false) => store.epic(id)?.description,
        (Owner::Project(id), _) => store.project(id)?.description,
    })
}

/// Sets a page's description, or its current state.
pub(crate) fn set_field(
    store: &mut Store,
    owner: Owner,
    state: bool,
    value: String,
) -> acta_core::Result<()> {
    let me = Author::Human;
    let value = Some(value);
    match (owner, state) {
        (Owner::Topic(id), true) => store.update_topic(
            id,
            TopicPatch {
                state: value,
                ..TopicPatch::default()
            },
            me,
        ),
        (Owner::Topic(id), false) => store.update_topic(
            id,
            TopicPatch {
                description: value,
                ..TopicPatch::default()
            },
            me,
        ),
        (Owner::Epic(id), true) => store.update_epic(
            id,
            EpicPatch {
                state: value,
                ..EpicPatch::default()
            },
            me,
        ),
        (Owner::Epic(id), false) => store.update_epic(
            id,
            EpicPatch {
                description: value,
                ..EpicPatch::default()
            },
            me,
        ),
        (Owner::Project(id), _) => store.update_project(
            id,
            ProjectPatch {
                description: value,
                ..ProjectPatch::default()
            },
            me,
        ),
    }
}

#[cfg(test)]
mod tests {
    use acta_core::model::{ChangeKind, EntryKind, KbKind, PageReq, Status};
    use acta_core::store::{NewEntry, NewKb, NewQuestion, NewTopic};

    use super::*;

    const TEXT: &str = "Alexandre's list:\n\n- [ ] Ship\n- [x] Test";

    fn click(line: usize, was: &str, checked: bool) -> TaskClick {
        TaskClick {
            line,
            was: was.into(),
            checked,
        }
    }

    /// A text of each kind, and how to read it.
    fn texts(store: &mut Store) -> Vec<TaskText> {
        let me = Author::Human;
        let project = store.create_project("Acta", TEXT, me).unwrap();
        let topic = NewTopic {
            project,
            epic: None,
            title: "Installer".into(),
            description: TEXT.into(),
            status: Status::Planned,
        };
        let topic = store.create_topic(topic, me).unwrap();
        let owner = Owner::Topic(topic);
        set_field(store, owner, true, TEXT.into()).unwrap();
        let entry = NewEntry {
            kind: EntryKind::Progress,
            text: TEXT.into(),
            state: None,
            status: None,
        };
        let entry = store.log(topic, entry, me).unwrap().id;
        let note = store.add_note(project, TEXT, me).unwrap();
        let question = NewQuestion {
            owner,
            text: "Which steps?".into(),
            asked_to: None,
            expected_on: None,
        };
        let question = store.ask(question, me).unwrap();
        store.answer(question, Some(TEXT), false, me).unwrap();
        let kb = NewKb {
            owner,
            kind: KbKind::Document,
            title: "Steps".into(),
            summary: "What is left before the release.".into(),
            body: TEXT.into(),
            from_file: false,
        };
        let kb = store.kb_create(kb, me).unwrap();
        vec![
            TaskText::Description(Owner::Project(project)),
            TaskText::Description(owner),
            TaskText::State(owner),
            TaskText::Entry(entry),
            TaskText::Note(note),
            TaskText::Answer(question),
            TaskText::Kb(kb),
        ]
    }

    fn read(store: &Store, what: TaskText) -> String {
        match what {
            TaskText::Description(owner) => field(store, owner, false).unwrap(),
            TaskText::State(owner) => field(store, owner, true).unwrap(),
            TaskText::Entry(id) => store.entry(id).unwrap().text,
            TaskText::Note(id) => store.note(id).unwrap().text,
            TaskText::Answer(id) => store.question(id).unwrap().answer.unwrap(),
            TaskText::Kb(id) => store.kb_entry(id).unwrap().body,
        }
    }

    #[test]
    fn a_task_is_ticked_in_every_text_and_undone() {
        let mut temp = crate::db::test_support::temp_store();
        let store = &mut temp.store;
        for what in texts(store) {
            let undo = write(store, what, &click(2, "- [ ] Ship", true)).unwrap();
            assert_eq!(
                read(store, what),
                TEXT.replace("[ ] Ship", "[x] Ship"),
                "{what:?}"
            );
            // The text changed under the click: nothing is written.
            let stale = write(store, what, &click(2, "- [ ] Ship", true));
            assert!(
                matches!(stale, Err(acta_core::Error::StaleRevision { .. })),
                "{what:?}"
            );
            let redo = undo.apply(store).unwrap().expect("still what it left");
            assert_eq!(read(store, what), TEXT, "{what:?}");
            redo.apply(store).unwrap().expect("a redo");
            assert_ne!(read(store, what), TEXT, "{what:?}");
        }
    }

    #[test]
    fn a_document_s_history_names_the_task() {
        let mut temp = crate::db::test_support::temp_store();
        let store = &mut temp.store;
        let Some(TaskText::Kb(id)) = texts(store).pop() else {
            panic!("the document is last");
        };
        write(store, TaskText::Kb(id), &click(3, "- [x] Test", false)).unwrap();
        let history = store.kb_history(id, PageReq::first(5)).unwrap().items;
        assert_eq!(history[0].change, ChangeKind::Unchecked);
        assert_eq!(history[0].section.as_deref(), Some("Test"));
    }
}
