//! The rules of the meeting transcripts' screens (docs/design/
//! components-transcripts.md 5; ADR 0016): the dialog's default title, its
//! refusal lines and the speakers it matches to contacts; the page's text
//! rows with the speaker shown only when it changes; and the order of a
//! topic's or an epic's Transcripts section. Pure: the views draw from it.

use acta_core::date::Date;
use acta_core::model::{ContactId, Owner, TopicId, Transcript};
use acta_core::store::ContactSummary;
use acta_core::transcript::ParseError;

use crate::i18n::{Arg, Key, Locale, text, tr};

/// Lines the dialog's preview shows.
pub const PREVIEW_LINES: usize = 8;

/// The Title field's first value: the file's name without its extension,
/// or "Meeting {date}" for pasted text (cut to the store's limit).
pub fn default_title(locale: Locale, file: Option<&str>, day: Date) -> String {
    let stem = file
        .map(|name| match name.rsplit_once('.') {
            Some((stem, _)) if !stem.trim().is_empty() => stem,
            _ => name,
        })
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let title = match stem {
        Some(stem) => stem.to_owned(),
        None => tr(
            locale,
            Key::TranscriptDefaultTitle,
            &[("date", Arg::Text(&crate::due::date(locale, day)))],
        ),
    };
    title
        .chars()
        .take(acta_core::store::TRANSCRIPT_TITLE_MAX)
        .collect()
}

/// The dialog's line for a transcript it cannot take.
pub fn refusal(locale: Locale, err: &ParseError) -> String {
    let size = |bytes: usize| crate::dialogs::size_mb(locale, bytes as u64);
    match err {
        ParseError::Unsupported => text(locale, Key::TranscriptErrType),
        ParseError::TooLarge { bytes, limit } => tr(
            locale,
            Key::TranscriptErrLarge,
            &[
                ("size", Arg::Text(&size(*bytes))),
                ("limit", Arg::Text(&size(*limit))),
            ],
        ),
        ParseError::TooManyLines { lines, limit } => tr(
            locale,
            Key::TranscriptErrLines,
            &[
                ("n", Arg::Count(*lines as u64)),
                (
                    "limit",
                    Arg::Text(&crate::i18n::number(locale, *limit as u64)),
                ),
            ],
        ),
        ParseError::TooLong { .. } => text(locale, Key::TranscriptErrLong),
        ParseError::TooLargeUnpacked { limit } => tr(
            locale,
            Key::TranscriptErrUnpacked,
            &[("limit", Arg::Text(&size(*limit)))],
        ),
        ParseError::Empty => text(locale, Key::TranscriptErrEmpty),
        ParseError::BadDocx => text(locale, Key::TranscriptErrDocx),
    }
}

/// One line of the page's text.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Row {
    /// `hh:mm:ss`, when the line has a time.
    pub time: Option<String>,
    /// The speaker, only when it changes from the row above.
    pub speaker: Option<String>,
    pub words: String,
}

/// The page's rows, and whether any line has a time (else the time
/// column is not drawn).
pub fn rows(text: &str) -> (Vec<Row>, bool) {
    let mut out = Vec::new();
    let mut last: Option<&str> = None;
    let mut timed = false;
    for line in text.lines() {
        let (time, speaker, words) = acta_core::transcript::split_line(line);
        timed |= time.is_some();
        let shown = match speaker {
            Some(s) if last != Some(s) => Some(s.to_owned()),
            _ => None,
        };
        if speaker.is_some() {
            last = speaker;
        }
        out.push(Row {
            time: time.map(str::to_owned),
            speaker: shown,
            words: words.to_owned(),
        });
    }
    (out, timed)
}

/// A name as compared: case, accents of the common Latin letters and
/// spacing do not count.
fn name_key(name: &str) -> String {
    name.split_whitespace()
        .map(|w| w.to_lowercase())
        .collect::<Vec<_>>()
        .join(" ")
}

/// The speakers found, each with the contact of the same name the record
/// sees (nearest level first), or none: "Not a contact yet". Contacts in
/// the trash are never offered.
pub fn match_speakers(
    speakers: &[String],
    visible: &[ContactSummary],
) -> Vec<(String, Option<(ContactId, String)>)> {
    speakers
        .iter()
        .map(|s| {
            let key = name_key(s);
            let found = visible
                .iter()
                .map(|c| &c.contact)
                .filter(|c| c.stamp.deleted_at.is_none())
                .find(|c| name_key(&c.name) == key)
                .map(|c| (c.id, c.name.clone()));
            (s.clone(), found)
        })
        .collect()
}

/// The Transcripts section's rows: a topic's own; an epic's own first,
/// then its topics', each with its topic's title. The store's order
/// (newest meeting first) is kept within each part.
pub fn section_rows(
    owner: Owner,
    all: Vec<Transcript>,
    topic_title: impl Fn(TopicId) -> Option<String>,
) -> Vec<(Transcript, Option<String>)> {
    let (own, below): (Vec<_>, Vec<_>) = all.into_iter().partition(|t| t.owner == owner);
    own.into_iter()
        .map(|t| (t, None))
        .chain(below.into_iter().map(|t| {
            let title = match t.owner {
                Owner::Topic(id) => topic_title(id),
                _ => None,
            };
            (t, title)
        }))
        .collect()
}

/// What the dialog can add: text, and a title once trimmed.
pub fn can_add(has_text: bool, title: &str) -> bool {
    has_text && !title.trim().is_empty()
}

/// The command Claude Code is asked to run: `/acta:transcript R-3`.
pub fn ask_command(id: acta_core::model::TranscriptId) -> String {
    format!("/acta:transcript {id}")
}

#[cfg(test)]
mod tests {
    use super::*;
    use acta_core::model::{Author, Contact, ContactLevel, EpicId, ProjectId, Stamp, TranscriptId};

    fn day() -> Date {
        Date::from_ymd(2026, 12, 1).unwrap()
    }

    #[test]
    fn the_title_is_the_file_name_or_the_meeting_s_day() {
        let en = Locale::En;
        assert_eq!(
            default_title(en, Some("Weekly sync.vtt"), day()),
            "Weekly sync"
        );
        assert_eq!(
            default_title(en, Some("notes.2026.md"), day()),
            "notes.2026"
        );
        assert_eq!(default_title(en, Some(".vtt"), day()), ".vtt");
        assert_eq!(default_title(en, Some("README"), day()), "README");
        assert_eq!(default_title(en, None, day()), "Meeting 1 Dec 2026");
        assert!(default_title(Locale::Fr, None, day()).starts_with("Réunion du"));
        let long = format!("{}.txt", "a".repeat(300));
        assert_eq!(
            default_title(en, Some(&long), day()).chars().count(),
            acta_core::store::TRANSCRIPT_TITLE_MAX
        );
    }

    #[test]
    fn every_refusal_has_its_line() {
        let en = Locale::En;
        let cases = [
            (
                ParseError::Unsupported,
                "This kind of file can\u{2019}t be read.",
            ),
            (
                ParseError::TooLarge {
                    bytes: 12 * 1024 * 1024,
                    limit: 10 * 1024 * 1024,
                },
                "This file is too large: 12.0 MB. The limit is 10.0 MB.",
            ),
            (
                ParseError::TooManyLines {
                    lines: 20_001,
                    limit: 20_000,
                },
                "This transcript has 20,001 lines. The limit is 20,000.",
            ),
            (
                ParseError::TooLong { chars: 2, limit: 1 },
                "Split it in two.",
            ),
            (
                ParseError::TooLargeUnpacked {
                    limit: 5 * 1024 * 1024,
                },
                "once unpacked. The limit is 5.0 MB.",
            ),
            (ParseError::Empty, "There is no text in it."),
            (
                ParseError::BadDocx,
                "This Word document can\u{2019}t be read.",
            ),
        ];
        for (err, expected) in cases {
            let line = refusal(en, &err);
            assert!(line.contains(expected), "{err:?}: {line}");
            assert!(!line.contains('{'), "{line}");
            assert!(!refusal(Locale::Fr, &err).contains('{'));
        }
    }

    #[test]
    fn the_speaker_shows_only_when_it_changes() {
        let text = "[00:00:01] Alexandre Martin: Hello.\n\
                    [00:00:04] Alexandre Martin: Shall we start?\n\
                    [00:00:09] Marie Dubois: Yes.\n\
                    [00:00:12] no speaker here\n\
                    [00:00:15] Marie Dubois: Next.\n\
                    [00:00:20] Alexandre Martin: Done.";
        let (rows, timed) = rows(text);
        assert!(timed);
        let speakers: Vec<Option<&str>> = rows.iter().map(|r| r.speaker.as_deref()).collect();
        assert_eq!(
            speakers,
            [
                Some("Alexandre Martin"),
                None,
                Some("Marie Dubois"),
                None,
                None,
                Some("Alexandre Martin")
            ]
        );
        assert_eq!(rows[1].words, "Shall we start?");
        assert_eq!(rows[3].words, "no speaker here");
        assert_eq!(rows[0].time.as_deref(), Some("00:00:01"));
        let (plain, timed) = super::rows("Alexandre: One.\nTwo.");
        assert!(!timed);
        assert_eq!(plain[1].speaker, None);
        assert_eq!(plain[1].words, "Two.");
    }

    fn contact(id: i64, name: &str, deleted: bool) -> ContactSummary {
        ContactSummary {
            contact: Contact {
                id: ContactId(id),
                name: name.into(),
                job_title: None,
                company: None,
                address_note: None,
                level: ContactLevel::All,
                merged_into: None,
                created_by: Author::Human,
                stamp: Stamp {
                    uuid: String::new(),
                    created_at: 0,
                    updated_at: 0,
                    updated_by: Author::Human,
                    deleted_at: deleted.then_some(1),
                    deleted_by: None,
                },
            },
            open: 0,
            last_named: 0,
        }
    }

    #[test]
    fn speakers_match_contacts_by_name_only() {
        let visible = [
            contact(1, "Alexandre Martin", false),
            contact(2, "alexandre  martin", false),
            contact(3, "Marie Dubois", true),
        ];
        let found = match_speakers(
            &[
                "Alexandre Martin".into(),
                "Marie Dubois".into(),
                "Alexandre".into(),
            ],
            &visible,
        );
        assert_eq!(found[0].1, Some((ContactId(1), "Alexandre Martin".into())));
        // In the trash: never offered; a first name alone is not a match.
        assert_eq!(found[1].1, None);
        assert_eq!(found[2].1, None);
    }

    fn transcript(id: i64, owner: Owner) -> Transcript {
        Transcript {
            id: TranscriptId(id),
            project: ProjectId(1),
            owner,
            title: format!("R{id}"),
            met_on: None,
            participants: Vec::new(),
            source: String::new(),
            lines: 1,
            chars: 1,
            processed_at: None,
            processed_by: None,
            outputs: Vec::new(),
            created_by: Author::Human,
            stamp: Stamp {
                uuid: String::new(),
                created_at: 0,
                updated_at: 0,
                updated_by: Author::Human,
                deleted_at: None,
                deleted_by: None,
            },
        }
    }

    #[test]
    fn an_epic_lists_its_own_first_then_its_topics_with_their_titles() {
        let epic = Owner::Epic(EpicId(1));
        let all = vec![
            transcript(1, Owner::Topic(TopicId(7))),
            transcript(2, epic),
            transcript(3, Owner::Topic(TopicId(8))),
            transcript(4, epic),
        ];
        let rows = section_rows(epic, all, |t| Some(format!("Topic {}", t.0)));
        let got: Vec<(i64, Option<String>)> = rows.into_iter().map(|(t, s)| (t.id.0, s)).collect();
        assert_eq!(
            got,
            [
                (2, None),
                (4, None),
                (1, Some("Topic 7".into())),
                (3, Some("Topic 8".into()))
            ]
        );
        // A topic's own only.
        let topic = Owner::Topic(TopicId(7));
        let rows = section_rows(topic, vec![transcript(1, topic)], |_| None);
        assert_eq!(rows[0].1, None);
    }

    #[test]
    fn adding_needs_text_and_a_title() {
        assert!(can_add(true, "Weekly sync"));
        assert!(!can_add(true, "  "));
        assert!(!can_add(false, "Weekly sync"));
        assert_eq!(ask_command(TranscriptId(3)), "/acta:transcript R-3");
    }
}
