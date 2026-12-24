//! The rules of the meeting transcripts' screens (docs/design/
//! components-transcripts.md 5; ADR 0016): the dialog's default title, its
//! refusal lines and the speakers it matches to contacts; the page's text
//! rows with the speaker shown only when it changes; and the order of a
//! topic's or an epic's Transcripts section. Pure: the views draw from it.

use std::ops::Range;
use std::sync::Arc;

use acta_core::date::Date;
use acta_core::model::{ContactId, Owner, TopicId, Transcript};
use acta_core::store::ContactSummary;
use acta_core::transcript::{self, ParseError, Parsed};

use crate::i18n::{Arg, Key, Locale, text, tr};
use crate::viewer_text::Pos;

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

/// Why the dialog cannot take a transcript: the parsers' refusal, or a
/// file that cannot be opened or read (gone, a folder, locked).
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Refusal {
    Parse(ParseError),
    Unreadable,
}

/// Reads a dropped or chosen file: refused by its name first (another
/// kind is never opened), then by its size, then read up to one byte over
/// the limit and parsed. Runs off the UI thread.
pub fn read_file(path: &std::path::Path) -> Result<Parsed, Refusal> {
    use std::io::Read as _;
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    if transcript::Format::from_name(&name).is_none() {
        return Err(Refusal::Parse(ParseError::Unsupported));
    }
    let file = std::fs::File::open(path).map_err(|_| Refusal::Unreadable)?;
    let meta = file.metadata().map_err(|_| Refusal::Unreadable)?;
    if !meta.is_file() {
        return Err(Refusal::Unreadable);
    }
    let limit = transcript::MAX_FILE_BYTES;
    let too_large = |bytes: usize| Refusal::Parse(ParseError::TooLarge { bytes, limit });
    if meta.len() > limit as u64 {
        return Err(too_large(meta.len() as usize));
    }
    let mut bytes = Vec::new();
    file.take(limit as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| Refusal::Unreadable)?;
    if bytes.len() > limit {
        return Err(too_large(bytes.len()));
    }
    transcript::parse_file(&name, &bytes).map_err(Refusal::Parse)
}

/// The dialog's line for a transcript it cannot take.
pub fn refusal(locale: Locale, refusal: &Refusal) -> String {
    match refusal {
        Refusal::Parse(err) => parse_refusal(locale, err),
        Refusal::Unreadable => text(locale, Key::TranscriptErrRead),
    }
}

fn parse_refusal(locale: Locale, err: &ParseError) -> String {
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
    /// The line's time, when it has one, in the shortest form that holds
    /// the transcript's last one: `4:05`, `14:05` or `1:04:05`.
    pub time: Option<String>,
    /// Who says the line, when it is known.
    pub speaker: Option<Arc<str>>,
    /// The speaker is shown: it changes from the row above.
    pub changes: bool,
    pub words: String,
}

/// What parts a speaker from the words in [`Row::text`]: no name holds it,
/// so nothing found or selected as a word goes over it.
const PART: char = '\t';

impl Row {
    /// The speaker as the row shows it.
    pub fn shown_speaker(&self) -> Option<&str> {
        self.speaker.as_deref().filter(|_| self.changes)
    }

    /// The row as one text, in reading order, for find and for the
    /// selection: the speaker shown, [`PART`], the words. Never the time.
    pub fn text(&self) -> String {
        match self.shown_speaker() {
            Some(name) => format!("{name}{PART}{}", self.words),
            None => self.words.clone(),
        }
    }

    /// Where the words start in [`Row::text`].
    pub fn words_at(&self) -> usize {
        self.shown_speaker()
            .map_or(0, |name| name.len() + PART.len_utf8())
    }

    /// The length of [`Row::text`].
    pub fn len(&self) -> usize {
        self.words_at() + self.words.len()
    }

    /// The part of [`Row::text`] that `col` is in, the speaker or the
    /// words, and where it starts.
    pub fn part_at(&self, col: usize) -> (usize, &str) {
        let words = self.words_at();
        match self.shown_speaker() {
            Some(name) if col < words => (0, name),
            _ => (words, &self.words),
        }
    }

    /// What of `range` (bytes of [`Row::text`]) is in the speaker and in
    /// the words, each in its own bytes.
    pub fn parts(&self, range: &Range<usize>) -> [Option<Range<usize>>; 2] {
        let words = self.words_at();
        let name = self.shown_speaker().map_or(0, str::len);
        let within = |from: usize, len: usize| {
            let (a, b) = (range.start.max(from), range.end.min(from + len));
            (a < b).then(|| a - from..b - from)
        };
        [within(0, name), within(words, self.words.len())]
    }
}

/// What `Mod+C` copies of `rows` from `from` to `to` (places in
/// [`Row::text`]): one line per row, "14:05 Alexandre: words", the speaker
/// on every one. A row at an end with none of its words selected gives no
/// line; part of a name alone is copied as it is.
pub fn copied(rows: &[Row], from: Pos, to: Pos) -> String {
    let mut out: Vec<String> = Vec::new();
    for (at, row) in rows.iter().enumerate().take(to.line + 1).skip(from.line) {
        let start = if at == from.line { from.col } else { 0 };
        let end = if at == to.line { to.col } else { usize::MAX };
        let [name, words] = row.parts(&(start..end));
        let words = words.and_then(|r| row.words.get(r));
        if words.is_none() {
            if from.line == to.line {
                return name
                    .and_then(|r| row.shown_speaker()?.get(r))
                    .unwrap_or_default()
                    .to_owned();
            }
            if (at == from.line || at == to.line) && !row.words.is_empty() {
                continue;
            }
        }
        let mut line = String::new();
        if let Some(time) = &row.time {
            line.push_str(time);
            line.push(' ');
        }
        if let Some(speaker) = &row.speaker {
            line.push_str(speaker);
            line.push_str(": ");
        }
        line.push_str(words.unwrap_or_default());
        out.push(line.trim_end().to_owned());
    }
    out.join("\n")
}

/// The page's rows, and whether any line has a time (else the time
/// column is not drawn).
pub fn rows(text: &str) -> (Vec<Row>, bool) {
    let mut out = Vec::new();
    let mut last: Option<Arc<str>> = None;
    let mut timed = false;
    for (time, speaker, words) in acta_core::transcript::split_lines(text) {
        timed |= time.is_some();
        let changes = speaker.is_some() && speaker != last.as_deref();
        if changes {
            last = speaker.map(Arc::from);
        }
        out.push(Row {
            time: time.map(str::to_owned),
            speaker: last.clone().filter(|_| speaker.is_some()),
            changes,
            words: words.to_owned(),
        });
    }
    let last = out
        .iter()
        .filter_map(|row| seconds(row.time.as_deref()?))
        .max()
        .unwrap_or(0);
    for row in &mut out {
        if let Some(at) = row.time.as_deref().and_then(seconds) {
            row.time = Some(short_time(at, last));
        }
    }
    (out, timed)
}

/// `hh:mm:ss` in seconds (`None`: not a time, shown as written).
fn seconds(time: &str) -> Option<u32> {
    let mut parts = time.split(':');
    let mut next = || parts.next()?.parse::<u32>().ok();
    let (h, m, s) = (next()?, next()?, next()?);
    h.checked_mul(3600)?
        .checked_add(m.checked_mul(60)?)?
        .checked_add(s)
}

/// `at` in the shortest form that holds `last` (components-transcripts.md
/// 5, Reading the text), so every line of a transcript has the same one.
fn short_time(at: u32, last: u32) -> String {
    let (h, m, s) = (at / 3600, at / 60 % 60, at % 60);
    if last >= 3600 {
        format!("{h}:{m:02}:{s:02}")
    } else if last >= 600 {
        format!("{m:02}:{s:02}")
    } else {
        format!("{m}:{s:02}")
    }
}

/// A name as compared: case, accents and spacing do not count (the
/// store's own key for a person).
fn name_key(name: &str) -> String {
    acta_core::person::person_key(name)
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
            let err = Refusal::Parse(err);
            let line = refusal(en, &err);
            assert!(line.contains(expected), "{err:?}: {line}");
            assert!(!line.contains('{'), "{line}");
            assert!(!refusal(Locale::Fr, &err).contains('{'));
        }
        assert!(refusal(en, &Refusal::Unreadable).starts_with("This file can\u{2019}t be read."));
    }

    #[test]
    fn files_are_refused_by_name_size_and_read_errors() {
        let dir = tempfile::tempdir().unwrap();
        // By extension, never opened: the path does not even exist.
        assert_eq!(
            read_file(&dir.path().join("Weekly sync.mp4")),
            Err(Refusal::Parse(ParseError::Unsupported))
        );
        // By size, from the file's length (sparse: nothing is written).
        let big = dir.path().join("big.vtt");
        let f = std::fs::File::create(&big).unwrap();
        f.set_len(transcript::MAX_FILE_BYTES as u64 + 1).unwrap();
        drop(f);
        assert!(matches!(
            read_file(&big),
            Err(Refusal::Parse(ParseError::TooLarge { .. }))
        ));
        // Gone, or a folder with a transcript's name: cannot be read.
        assert_eq!(
            read_file(&dir.path().join("missing.vtt")),
            Err(Refusal::Unreadable)
        );
        let folder = dir.path().join("folder.vtt");
        std::fs::create_dir(&folder).unwrap();
        assert_eq!(read_file(&folder), Err(Refusal::Unreadable));
        // A good one reads.
        let good = dir.path().join("Weekly sync.txt");
        std::fs::write(&good, "Alexandre: Hello.\nMarie: Hi.").unwrap();
        assert_eq!(read_file(&good).unwrap().lines, 2);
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
        let speakers: Vec<Option<&str>> = rows.iter().map(Row::shown_speaker).collect();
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
        assert_eq!(rows[0].time.as_deref(), Some("0:01"));
        // The last time decides the form of every line's.
        assert_eq!(short_time(245, 599), "4:05");
        assert_eq!(short_time(245, 600), "04:05");
        assert_eq!(short_time(845, 3599), "14:05");
        assert_eq!(short_time(245, 3600), "0:04:05");
        assert_eq!(short_time(3845, 3845), "1:04:05");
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
            contact(4, "Hélène Lefèvre", false),
        ];
        let found = match_speakers(
            &[
                "Alexandre Martin".into(),
                "Marie Dubois".into(),
                "Alexandre".into(),
                "helene lefevre".into(),
            ],
            &visible,
        );
        assert_eq!(found[0].1, Some((ContactId(1), "Alexandre Martin".into())));
        // In the trash: never offered; a first name alone is not a match.
        assert_eq!(found[1].1, None);
        assert_eq!(found[2].1, None);
        // Accents and case fold.
        assert_eq!(found[3].1, Some((ContactId(4), "Hélène Lefèvre".into())));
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
