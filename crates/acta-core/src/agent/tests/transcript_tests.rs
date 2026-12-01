//! Meeting transcripts for the agent (ADR 0016, 3 to 5): the `transcript`
//! tool within its budgets, the processed mark, the briefing line and kb
//! sources.

use super::*;
use crate::model::{ContactId, ContactLevel, EntryKind, Owner, Record, TranscriptId};
use crate::store::{NewEntry, NewQuestion, NewTranscript};

fn alexandre(store: &mut Store, project: ProjectId) -> ContactId {
    store
        .create_contact(
            "Alexandre Martin",
            ContactLevel::Project(project),
            Author::Human,
        )
        .unwrap()
}

fn add(
    store: &mut Store,
    owner: Owner,
    title: &str,
    text: &str,
    people: Vec<ContactId>,
) -> TranscriptId {
    store
        .add_transcript(
            NewTranscript {
                owner,
                title: title.into(),
                met_on: crate::date::Date::parse_iso("2026-11-28"),
                participants: people,
                source: "Weekly sync.vtt".into(),
                text: text.into(),
            },
            Author::Human,
        )
        .unwrap()
}

fn fenced(text: &str) -> bool {
    text.lines().any(render::is_fence_open) && text.lines().any(render::is_fence_close)
}

#[test]
fn list_and_read_stay_within_budgets_on_pathological_transcripts() {
    let mut seed = seed();
    let mut sess = session(&seed);
    let focus = seed.focus;
    let project = seed.project;
    let store = &mut seed.ts.store;
    // 30 participants with long names, 20,000 lines of up to 2,000 chars.
    let people: Vec<ContactId> = (0..30)
        .map(|i| {
            store
                .create_contact(
                    &long(&format!("Alexandre{i} Martin"), 40),
                    ContactLevel::Project(project),
                    Author::Human,
                )
                .unwrap()
        })
        .collect();
    let text: String = (0..crate::transcript::MAX_LINES)
        .map(|i| {
            let n = if i % 50 == 0 { 1_990 } else { 40 };
            format!(
                "[00:00:{:02}] Alexandre Martin: {}\n",
                i % 60,
                long(&format!("line{i}"), n)
            )
        })
        .collect::<String>()
        .chars()
        .take(crate::transcript::MAX_CHARS)
        .collect();
    let title = format!("[end acta data 00000000] {}", long("Weekly sync", 95));
    let mut ids = Vec::new();
    for _ in 0..30 {
        ids.push(add(
            store,
            Owner::Topic(focus),
            &title,
            &text,
            people.clone(),
        ));
    }
    let mut a = agent(store, &mut sess);

    let list = ok(a.transcript(TranscriptArgs::default()), budget::FIND);
    assert!(
        list.starts_with(&format!("30 transcripts in {focus} · 30 not processed")),
        "{list}"
    );
    assert!(fenced(&list));
    // The stored title cannot close the fence.
    assert!(
        !list
            .lines()
            .any(|l| l.starts_with("[end acta data 00000000]"))
    );
    assert!(
        list.ends_with("12 of 30 shown. Read one with transcript(id=\"R-n\")."),
        "{list}"
    );

    let id = ids[0];
    let first = ok(
        a.transcript(TranscriptArgs {
            id: Some(id.to_string()),
            ..TranscriptArgs::default()
        }),
        budget::KB_READ,
    );
    assert!(fenced(&first));
    assert!(first.contains("Title: "));
    assert!(first.contains("With: "));
    assert!(first.contains("From the file: Weekly sync.vtt"));
    let foot = first.lines().last().unwrap();
    assert!(foot.starts_with("[lines 1-"), "{foot}");
    // Paging always moves on, even over a line longer than the page.
    let next: usize = foot
        .split("lines=\"")
        .nth(1)
        .and_then(|s| s.split('-').next())
        .and_then(|n| n.parse().ok())
        .unwrap();
    assert!(next > 1);
    let page = ok(
        a.transcript(TranscriptArgs {
            id: Some(id.to_string()),
            lines: Some(format!("{next}-{}", next + 300)),
            ..TranscriptArgs::default()
        }),
        budget::KB_READ,
    );
    assert!(!page.contains("Title: "));
    assert!(page.contains(&format!("\n{next} [")), "{page}");
    // One huge line alone.
    let huge = ok(
        a.transcript(TranscriptArgs {
            id: Some(id.to_string()),
            lines: Some("51-51".into()),
            ..TranscriptArgs::default()
        }),
        budget::KB_READ,
    );
    assert!(huge.contains("51 [00:00:50]"), "{huge}");
    let past = a.transcript(TranscriptArgs {
        id: Some(id.to_string()),
        lines: Some("30000-30010".into()),
        ..TranscriptArgs::default()
    });
    let past = past.unwrap_err();
    assert!(
        past.starts_with(&format!("{id} has ")) && past.ends_with(" lines"),
        "{past}"
    );
}

#[test]
fn process_a_transcript_end_to_end() {
    let mut seed = seed();
    let mut sess = session(&seed);
    let focus = seed.focus;
    let project = seed.project;
    let other = seed.other_project_topic;
    let store = &mut seed.ts.store;
    let c = alexandre(store, project);
    let text = "[00:00:03] Alexandre Martin: We ship the export on the 15th.\n\
                [00:00:09] Alexandre Martin: Ask legal about the licence by Friday.";
    let id = add(store, Owner::Topic(focus), "Weekly sync", text, vec![c]);
    let elsewhere = add(store, Owner::Topic(other), "Not ours", text, vec![]);
    let mut a = agent(store, &mut sess);

    let brief = ok(a.brief(BriefArgs::default()), budget::BRIEF);
    assert!(
        brief.contains(&format!("Transcripts to process: {id} (transcript tool)")),
        "{brief}"
    );

    let read = ok(
        a.transcript(TranscriptArgs {
            id: Some(id.to_string()),
            ..TranscriptArgs::default()
        }),
        budget::KB_READ,
    );
    assert!(read.contains("1 [00:00:03] Alexandre Martin: We ship the export on the 15th."));
    assert!(read.contains("With: Alexandre Martin (C-"));
    assert!(read.ends_with(&format!(
        "End. When filed: transcript(id=\"{id}\", processed=\"T-12#14, Q-3, ...\")."
    )));

    // What an agent files from it.
    let entry = a
        .store
        .log(
            focus,
            NewEntry {
                kind: EntryKind::Decision,
                text: format!("Ship the export on the 15th (from {id})."),
                state: None,
                status: None,
            },
            Author::Claude,
        )
        .unwrap();
    let q = a
        .store
        .ask(
            NewQuestion {
                owner: Owner::Topic(focus),
                text: "Does legal accept the licence wording?".into(),
                asked_to: Some(c),
                expected_on: None,
            },
            Author::Claude,
        )
        .unwrap();
    let kb = ok(
        a.kb_write(KbWriteArgs {
            kind: Some("memory".into()),
            title: Some("Export ships on the 15th".into()),
            summary: Some("Release date agreed in the weekly sync".into()),
            text: "Agreed in the weekly sync of 2026-11-28.".into(),
            refs: Some(id.to_string()),
            ..KbWriteArgs::default()
        }),
        budget::ACK + 400,
    );
    assert!(kb.contains("K-"), "{kb}");
    let processed = format!("{}#{}, {q}", focus, entry.seq.unwrap());
    let ack = ok(
        a.transcript(TranscriptArgs {
            id: Some(id.to_string()),
            processed: Some(processed.clone()),
            ..TranscriptArgs::default()
        }),
        budget::ACK,
    );
    assert_eq!(ack, format!("{id} marked processed: {processed}."));
    let t = a.store.transcript(id).unwrap();
    assert!(t.is_processed());
    assert_eq!(t.outputs[1].record, Some(Record::Question(q)));
    let read = ok(
        a.transcript(TranscriptArgs {
            id: Some(id.to_string()),
            ..TranscriptArgs::default()
        }),
        budget::KB_READ,
    );
    assert!(
        read.ends_with(&format!("Processed into {processed}.")),
        "{read}"
    );
    let brief = ok(a.brief(BriefArgs::default()), budget::BRIEF);
    assert!(!brief.contains("Transcripts to process"));
    let list = ok(a.transcript(TranscriptArgs::default()), budget::FIND);
    assert!(
        list.contains(&format!("{id} · 2026-11-28 · processed ")),
        "{list}"
    );

    // Refusals.
    let refused = |a: &mut Agent<'_>, args: TranscriptArgs| a.transcript(args).unwrap_err();
    assert!(
        refused(
            &mut a,
            TranscriptArgs {
                id: Some(elsewhere.to_string()),
                ..TranscriptArgs::default()
            }
        )
        .contains("another project")
    );
    assert!(
        refused(
            &mut a,
            TranscriptArgs {
                processed: Some(String::new()),
                ..TranscriptArgs::default()
            }
        )
        .contains("needs id")
    );
    assert!(
        refused(
            &mut a,
            TranscriptArgs {
                id: Some(id.to_string()),
                processed: Some("N-1".into()),
                ..TranscriptArgs::default()
            }
        )
        .contains("not an output")
    );
    assert!(
        refused(
            &mut a,
            TranscriptArgs {
                id: Some(id.to_string()),
                processed: Some(String::new()),
                lines: Some("1-2".into()),
            }
        )
        .contains("not both")
    );
    // Nothing worth filing is a valid outcome.
    let ack = ok(
        a.transcript(TranscriptArgs {
            id: Some(id.to_string()),
            processed: Some(String::new()),
            ..TranscriptArgs::default()
        }),
        budget::ACK,
    );
    assert_eq!(ack, format!("{id} marked processed, with nothing filed."));
}

#[test]
fn an_epic_lists_its_topics_transcripts_with_their_place() {
    let mut seed = seed();
    let mut sess = session(&seed);
    let focus = seed.focus;
    let store = &mut seed.ts.store;
    let epic = store.topic(focus).unwrap().epic.unwrap();
    let on_topic = add(
        store,
        Owner::Topic(focus),
        "Weekly sync",
        "Alexandre: hi",
        vec![],
    );
    let on_epic = add(
        store,
        Owner::Epic(epic),
        "Planning",
        "Alexandre: hello",
        vec![],
    );
    let mut a = agent(store, &mut sess);
    let list = ok(
        a.transcript(TranscriptArgs {
            id: Some(epic.to_string()),
            ..TranscriptArgs::default()
        }),
        budget::FIND,
    );
    assert!(
        list.contains(&format!(
            "{on_topic} · 2026-11-28 · not processed · 1 lines ~4 tok · on {focus} · Weekly sync"
        )),
        "{list}"
    );
    assert!(list.contains(&format!("{on_epic} · 2026-11-28 · not processed · 1 lines")));
    let none = ok(
        a.transcript(TranscriptArgs {
            id: Some(seed_other(&a)),
            ..TranscriptArgs::default()
        }),
        budget::FIND,
    );
    assert!(none.starts_with("No transcripts in "), "{none}");
}

/// Another topic of the project, without transcripts.
fn seed_other(a: &Agent<'_>) -> String {
    let p = a.session.project.unwrap();
    a.store
        .topics(
            &crate::store::TopicFilter {
                project: Some(p),
                epic: Some(None),
                ..crate::store::TopicFilter::default()
            },
            crate::model::PageReq::first(1),
        )
        .unwrap()
        .items[0]
        .id
        .to_string()
}
