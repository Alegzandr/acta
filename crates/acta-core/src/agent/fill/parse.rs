//! The outline grammar (ADR 0020, 2): one record per line, strict, refused
//! with line numbers, nothing guessed. It is an interface: changes are
//! additive.

use crate::agent::render::{self, limit};
use crate::date::Date;
use crate::model::{EntryKind, Level, Status};
use crate::store::{ImportKind, QUESTION_MAX};

/// Longest outline of one call, in characters.
pub const MAX_OUTLINE: usize = 24_000;
/// Records one call may name.
pub const MAX_RECORDS: usize = 150;
/// Longest source key.
pub const MAX_KEY: usize = 60;
/// Derived keys start with this; a source key may not.
pub const DERIVED: char = '~';

/// A problem at a line of the outline (from 1; 0 for the whole of it).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Problem {
    pub line: usize,
    pub text: String,
}

/// The kind a line names: a memory or a document may carry its level.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Head {
    /// `kind "title"`; for an entry the text after the colon.
    New(String),
    /// `kind = X-n`: the local number, checked against the kind's prefix.
    Id(i64),
    /// `kind = [key]`.
    Key,
}

/// One record line with the lines under it that describe it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Line {
    pub line: usize,
    pub kind: ImportKind,
    pub head: Head,
    pub key: Option<String>,
    /// Index of the record above it, `None` at the top level.
    pub parent: Option<usize>,
    pub level: Option<Level>,
    /// `>` lines, joined.
    pub body: Option<String>,
    pub state: Option<String>,
    pub summary: Option<String>,
    pub status: Option<Status>,
    pub due: Option<Date>,
    /// `report` of an epic or a topic, `asked` of a question.
    pub person: Option<String>,
    pub job: Option<String>,
    pub company: Option<String>,
    pub link: bool,
    pub keep_memory: bool,
    pub file: Option<String>,
    pub secrets_checked: bool,
    pub keep: bool,
    pub supersedes: Vec<i64>,
    pub entry: Option<(EntryKind, Date)>,
}

impl Line {
    fn new(line: usize, kind: ImportKind, parent: Option<usize>) -> Line {
        Line {
            line,
            kind,
            head: Head::Key,
            key: None,
            parent,
            level: None,
            body: None,
            state: None,
            summary: None,
            status: None,
            due: None,
            person: None,
            job: None,
            company: None,
            link: false,
            keep_memory: false,
            file: None,
            secrets_checked: false,
            keep: false,
            supersedes: Vec::new(),
            entry: None,
        }
    }

    /// The title, a question's or an entry's text; empty for a reference.
    pub fn title(&self) -> &str {
        match &self.head {
            Head::New(t) => t,
            _ => "",
        }
    }
}

/// A word of the outline quoted in a message: short, one line, harmless.
fn quoted(text: &str) -> String {
    render::defuse(&render::clip(&render::one_line(text), 24))
}

fn kind_of(word: &str) -> Option<ImportKind> {
    Some(match word {
        "project" => ImportKind::Project,
        "contact" => ImportKind::Contact,
        "epic" => ImportKind::Epic,
        "topic" => ImportKind::Topic,
        "question" => ImportKind::Question,
        "entry" => ImportKind::Entry,
        "note" => ImportKind::Note,
        "memory" => ImportKind::Memory,
        "doc" => ImportKind::Document,
        _ => return None,
    })
}

/// The word an outline uses for a kind.
pub fn word(kind: ImportKind) -> &'static str {
    match kind {
        ImportKind::Document => "doc",
        k => k.as_str(),
    }
}

/// The short id prefix of a kind, `None` for one that cannot be adopted.
fn prefix(kind: ImportKind) -> Option<&'static str> {
    Some(match kind {
        ImportKind::Epic => "E",
        ImportKind::Topic => "T",
        ImportKind::Question => "Q",
        ImportKind::Note => "N",
        ImportKind::Contact => "C",
        ImportKind::Memory | ImportKind::Document => "K",
        ImportKind::Project | ImportKind::Entry => return None,
    })
}

fn parse_id(prefix: &str, text: &str) -> Option<i64> {
    let (p, n) = text.trim().split_once('-')?;
    (p.eq_ignore_ascii_case(prefix) && !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()))
        .then(|| n.parse().ok())
        .flatten()
        .filter(|n| *n > 0)
}

/// Takes a trailing ` [key]` off a record line.
fn take_key(rest: &str) -> Result<(&str, Option<String>), String> {
    let Some(inner) = rest.strip_suffix(']') else {
        return Ok((rest, None));
    };
    let Some(at) = inner.rfind('[') else {
        return Ok((rest, None));
    };
    let before = &rest[..at];
    if !before.is_empty() && !before.ends_with(' ') {
        return Ok((rest, None));
    }
    let key = inner[at + 1..].trim();
    if key.is_empty() {
        return Err("empty key []".into());
    }
    if key.starts_with(DERIVED) {
        return Err(format!("a key cannot start with {DERIVED}"));
    }
    if key.chars().any(char::is_control) {
        return Err("a key has a control character".into());
    }
    let n = render::chars(key);
    if n > MAX_KEY {
        return Err(render::over_limit("the key", MAX_KEY, n));
    }
    Ok((before.trim_end(), Some(key.to_owned())))
}

/// Takes `"title"` off the start; `\"` is a quote inside it.
fn take_title(rest: &str) -> Result<(String, &str), String> {
    let Some(text) = rest.strip_prefix('"') else {
        return Err("a title in double quotes is missing".into());
    };
    let mut out = String::new();
    let mut chars = text.char_indices();
    while let Some((i, c)) = chars.next() {
        match c {
            '\\' => match chars.next() {
                Some((_, c @ ('"' | '\\'))) => out.push(c),
                Some((_, c)) => {
                    out.push('\\');
                    out.push(c);
                }
                None => break,
            },
            '"' => return Ok((render::one_line(&out), &text[i + 1..])),
            c => out.push(c),
        }
    }
    Err("the title has no closing quote".into())
}

fn date(text: &str) -> Result<Date, String> {
    Date::parse_iso(text.trim())
        .filter(|d| d.in_range())
        .ok_or_else(|| format!("\"{}\" is not a date YYYY-MM-DD", quoted(text)))
}

fn set<T>(slot: &mut Option<T>, value: T, name: &str) -> Result<(), String> {
    if slot.is_some() {
        return Err(format!("{name} is given twice"));
    }
    *slot = Some(value);
    Ok(())
}

fn property(l: &mut Line, p: &str) -> Result<(), String> {
    use ImportKind::*;
    let (name, arg) = match p.split_once(' ') {
        Some((n, a)) => (n, a.trim()),
        None => (p, ""),
    };
    match (l.kind, name) {
        (Project, "link") if !l.link => {
            l.link = true;
            match arg {
                "" => {}
                "keep-memory" => l.keep_memory = true,
                _ => return Err("link takes nothing, or keep-memory".into()),
            }
        }
        (Contact, _) if l.job.is_none() && l.company.is_none() => {
            // `job, company`: the first comma, as a company may hold one.
            let (job, company) = match p.split_once(',') {
                Some((j, c)) => (j.trim(), c.trim()),
                None => (p, ""),
            };
            for (what, v, slot) in [
                ("the job title", job, &mut l.job),
                ("the company", company, &mut l.company),
            ] {
                let n = render::chars(v);
                if n > crate::store::DETAIL_MAX {
                    return Err(render::over_limit(what, crate::store::DETAIL_MAX, n));
                }
                if n > 0 {
                    *slot = Some(v.to_owned());
                }
            }
        }
        (Epic | Topic | Question, "due") if !arg.is_empty() => set(&mut l.due, date(arg)?, "due")?,
        (Epic | Topic, "report") | (Question, "asked") if !arg.is_empty() => {
            let n = render::chars(arg);
            if n > crate::person::MAX_CHARS {
                return Err(render::over_limit(name, crate::person::MAX_CHARS, n));
            }
            set(&mut l.person, arg.to_owned(), name)?;
        }
        (Topic, _) if arg.is_empty() && Status::parse(name).is_some() => {
            set(
                &mut l.status,
                Status::parse(name).expect("checked"),
                "the status",
            )?;
        }
        (Document, "file") if !arg.is_empty() => set(&mut l.file, arg.to_owned(), "file")?,
        (Document, "secrets") if arg == "checked" => l.secrets_checked = true,
        (Memory | Document, "keep") if arg.is_empty() => l.keep = true,
        (Memory | Document, "supersedes") if l.supersedes.is_empty() => {
            for id in arg.split(',') {
                let id = parse_id("K", id).ok_or("supersedes takes K ids, such as K-4")?;
                if !l.supersedes.contains(&id) {
                    l.supersedes.push(id);
                }
            }
            if l.supersedes.len() > crate::store::MAX_SUPERSEDES {
                return Err(format!(
                    "supersedes takes at most {} ids",
                    crate::store::MAX_SUPERSEDES
                ));
            }
        }
        (k, _) => {
            return Err(format!("{} takes no property \"{}\"", word(k), quoted(p)));
        }
    }
    Ok(())
}

/// The record of a line (its text without the indent).
fn record(line: usize, text: &str, parent: Option<usize>) -> Result<Line, String> {
    let (first, rest) = text.split_once(' ').unwrap_or((text, ""));
    let kind = kind_of(first).ok_or_else(|| format!("unknown kind \"{}\"", quoted(first)))?;
    let mut l = Line::new(line, kind, parent);
    let (mut rest, key) = take_key(rest.trim())?;
    l.key = key;

    if let Some(named) = rest.strip_prefix('=') {
        let named = named.trim();
        if kind == ImportKind::Project {
            return Err(
                "a project cannot be adopted; linking an existing one is the user's".into(),
            );
        }
        if named.is_empty() {
            if l.key.is_none() {
                return Err("= takes an id or a [key]".into());
            }
            l.head = Head::Key;
            return Ok(l);
        }
        let p = prefix(kind).ok_or_else(|| format!("{} cannot be adopted", word(kind)))?;
        let id = parse_id(p, named)
            .ok_or_else(|| format!("= takes {p}-n for {}, then a [key]", word(kind)))?;
        l.head = Head::Id(id);
        return Ok(l);
    }

    if matches!(kind, ImportKind::Memory | ImportKind::Document)
        && let Some((w, r)) = rest.split_once(' ')
        && let Some(level) = Level::parse(w)
    {
        l.level = Some(level);
        rest = r.trim_start();
    }

    if kind == ImportKind::Entry {
        let bad = "an entry is: entry progress|decision|discussion YYYY-MM-DD: text";
        let (head, body) = rest.split_once(':').ok_or(bad)?;
        let (k, d) = head.trim().split_once(' ').ok_or(bad)?;
        let k = EntryKind::parse(k)
            .filter(|k| *k != EntryKind::System)
            .ok_or(bad)?;
        l.entry = Some((k, date(d)?));
        let body = render::one_line(body);
        if body.is_empty() {
            return Err(bad.into());
        }
        let n = render::chars(&body);
        if n > limit::LOG_TEXT {
            return Err(render::over_limit("the entry", limit::LOG_TEXT, n));
        }
        l.head = Head::New(body);
        return Ok(l);
    }

    let (title, after) = take_title(rest)?;
    if title.is_empty() {
        return Err("the title is empty".into());
    }
    let max = match kind {
        ImportKind::Question => QUESTION_MAX,
        ImportKind::Note => limit::NOTE,
        ImportKind::Contact => crate::person::MAX_CHARS,
        _ => limit::TITLE,
    };
    let n = render::chars(&title);
    if n > max {
        return Err(render::over_limit("the title", max, n));
    }
    l.head = Head::New(title);
    let after = after.trim();
    if after.is_empty() {
        return Ok(l);
    }
    let Some(props) = after.strip_prefix('·') else {
        return Err("after the title: properties, each after \" · \", then a [key]".into());
    };
    for p in props.split('·').map(str::trim) {
        if p.is_empty() {
            return Err("an empty property".into());
        }
        property(&mut l, p)?;
    }
    if l.secrets_checked && l.file.is_none() {
        return Err("secrets checked goes with file".into());
    }
    Ok(l)
}

/// Where a kind may stand.
fn placed(kind: ImportKind, parent: Option<ImportKind>) -> Result<(), &'static str> {
    use ImportKind::*;
    match (kind, parent) {
        (Project | Contact | Epic | Note, None) => Ok(()),
        (Project | Contact | Epic | Note, Some(_)) => Err("goes at the top level"),
        (Topic, None | Some(Epic)) => Ok(()),
        (Topic, Some(_)) => Err("goes at the top level or under an epic"),
        (Question, Some(Epic | Topic)) => Ok(()),
        (Question, _) => Err("goes under a topic or an epic"),
        // Only topics have a timeline.
        (Entry, Some(Topic)) => Ok(()),
        (Entry, _) => Err("goes under a topic"),
        (Memory | Document, None | Some(Epic | Topic)) => Ok(()),
        (Memory | Document, Some(_)) => Err("goes at the top level, or under an epic or a topic"),
    }
}

fn finish(l: &Line) -> Result<(), String> {
    use ImportKind::*;
    if !matches!(l.head, Head::New(_)) {
        return Ok(());
    }
    if let Some(b) = &l.body {
        let (what, max) = match l.kind {
            Memory => ("the memory body", limit::MEMORY_BODY),
            Document => ("the document", limit::DOCUMENT_WRITE),
            Note => ("the note", limit::NOTE),
            _ => ("the description", limit::DESCRIPTION),
        };
        let n = render::chars(b)
            + if l.kind == Note {
                render::chars(l.title()) + 1
            } else {
                0
            };
        if n > max {
            return Err(render::over_limit(what, max, n));
        }
    }
    for (what, text, max) in [
        ("the state", &l.state, limit::STATE),
        ("the summary", &l.summary, limit::SUMMARY),
    ] {
        if let Some(t) = text {
            let n = render::chars(t);
            if n > max {
                return Err(render::over_limit(what, max, n));
            }
        }
    }
    if matches!(l.kind, Memory | Document) {
        if l.summary.is_none() {
            return Err("a summary: line is missing under it".into());
        }
        match (l.file.is_some(), l.body.is_some()) {
            (true, true) => return Err("file or > lines, not both".into()),
            (false, false) => return Err("its text is missing (> lines)".into()),
            _ => {}
        }
    }
    Ok(())
}

/// Parses an outline; every problem found, by line.
pub fn parse(outline: &str) -> Result<Vec<Line>, Vec<Problem>> {
    let whole = |text: String| vec![Problem { line: 0, text }];
    let n = render::chars(outline);
    if n > MAX_OUTLINE {
        return Err(whole(format!(
            "the outline is {n} chars; the limit is {MAX_OUTLINE}. Write it in parts (batch)."
        )));
    }
    let mut lines: Vec<Line> = Vec::new();
    let mut problems: Vec<Problem> = Vec::new();
    // The record open at each level; `None` where its line was refused, so
    // one bad line is reported once and not for each line under it.
    let mut stack: Vec<Option<usize>> = Vec::new();
    // The last record read, the only one description lines may follow.
    let mut last: Option<(usize, Option<usize>)> = None;
    for (i, raw) in outline.lines().enumerate() {
        let no = i + 1;
        let text = raw.trim_end();
        if text.is_empty() {
            continue;
        }
        let mut refuse = |text: String| problems.push(Problem { line: no, text });
        let body = text.trim_start_matches(' ');
        let indent = text.len() - body.len();
        if body.starts_with('\t') {
            refuse("indent with two spaces, not tabs".into());
            continue;
        }
        if indent % 2 != 0 {
            refuse("indent with two spaces per level".into());
            continue;
        }
        let depth = indent / 2;
        let detail = if body == ">" {
            Some((">", ""))
        } else if let Some(t) = body.strip_prefix("> ") {
            Some((">", t))
        } else if let Some(t) = body.strip_prefix("state:") {
            Some(("state:", t))
        } else {
            body.strip_prefix("summary:").map(|t| ("summary:", t))
        };
        if let Some((what, t)) = detail {
            let Some((at, of)) = last.filter(|(at, _)| at + 1 == depth) else {
                refuse(format!(
                    "a \"{what}\" line goes right under its record, two spaces in"
                ));
                continue;
            };
            let Some(of) = of else { continue };
            debug_assert_eq!(at + 1, depth);
            let l = &mut lines[of];
            use ImportKind::*;
            let allowed = matches!(l.head, Head::New(_))
                && match what {
                    ">" => matches!(l.kind, Project | Epic | Topic | Note | Memory | Document),
                    "state:" => matches!(l.kind, Epic | Topic),
                    _ => matches!(l.kind, Memory | Document),
                };
            if !allowed {
                refuse(format!("{} takes no \"{what}\" line here", word(l.kind)));
                continue;
            }
            match what {
                ">" => match &mut l.body {
                    Some(b) => {
                        b.push('\n');
                        b.push_str(t);
                    }
                    None => l.body = Some(t.to_owned()),
                },
                _ => {
                    let value = render::one_line(t);
                    let slot = if what == "state:" {
                        &mut l.state
                    } else {
                        &mut l.summary
                    };
                    if value.is_empty() {
                        refuse(format!("an empty {what}"));
                    } else if let Err(e) = set(slot, value, what) {
                        refuse(e);
                    }
                }
            }
            continue;
        }
        if depth > stack.len() {
            refuse("indented more than one level under the line above".into());
            continue;
        }
        stack.truncate(depth);
        let parent = match stack.last() {
            None => None,
            Some(Some(p)) => Some(*p),
            // Its parent was refused: said once, there.
            Some(None) => {
                stack.push(None);
                last = Some((depth, None));
                continue;
            }
        };
        let made = record(no, body, parent).and_then(|l| {
            placed(l.kind, parent.map(|p| lines[p].kind))
                .map_err(|e| format!("{} {e}", word(l.kind)))?;
            if l.kind == ImportKind::Project && !lines.is_empty() {
                return Err("the project is the first line, and there is one".into());
            }
            Ok(l)
        });
        match made {
            Ok(l) => {
                lines.push(l);
                stack.push(Some(lines.len() - 1));
                last = Some((depth, Some(lines.len() - 1)));
            }
            Err(e) => {
                refuse(e);
                stack.push(None);
                last = Some((depth, None));
            }
        }
    }
    for l in &mut lines {
        if let Some(b) = &mut l.body {
            *b = b.trim().to_owned();
            if b.is_empty() {
                l.body = None;
            }
        }
        if let Err(text) = finish(l) {
            problems.push(Problem { line: l.line, text });
        }
    }
    if lines.len() > MAX_RECORDS {
        return Err(whole(format!(
            "{} records; the limit is {MAX_RECORDS} per call. Write it in parts (batch).",
            lines.len()
        )));
    }
    for (i, l) in lines.iter().enumerate() {
        if let Some(k) = &l.key
            && let Some(other) = lines[..i].iter().find(|o| o.key.as_ref() == Some(k))
        {
            problems.push(Problem {
                line: l.line,
                text: format!("the same key as line {}", other.line),
            });
        }
    }
    if problems.is_empty() && lines.is_empty() {
        return Err(whole("the outline is empty".into()));
    }
    if problems.is_empty() {
        Ok(lines)
    } else {
        problems.sort_by_key(|p| p.line);
        Err(problems)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The example of ADR 0020, section 2.
    pub(crate) const EXAMPLE: &str = r#"project "Harbour" · link
contact "Marie Dubois" · Head of legal, Acme [csv:12]
epic "Storage" · due 2027-01-15 [notes:storage]
  > Encrypted local storage, snapshots and backups.
  topic "Encrypted database" · active · report Marie Dubois [todo:TODO.md:4]
    > Choose the cipher and where the key lives.
    state: SQLCipher works on Windows; key in Credential Manager. Next: WAL test.
    question "May backups leave the EU?" · asked Marie Dubois · due 2027-01-10
    entry decision 2026-10-02: Raw 32-byte key, no KDF (from notes.md, Alexandre)
  topic "Snapshots" · planned [gh#14]
  doc "Storage requirements" · file docs/storage.md
    summary: What storage must guarantee; read before changing the storage layer.
topic "Release checklist" · draft [todo:RELEASING.md:40]
note "Ask Alexandre about the logo" [notes.md:3]
memory project "Clippy runs with -D warnings" [file:CONTRIBUTING.md]
  summary: CI fails on any clippy warning; run it before proposing a commit.
  > The CI job runs cargo clippy --workspace --all-targets -- -D warnings.
"#;

    fn errors(outline: &str) -> Vec<(usize, String)> {
        parse(outline)
            .unwrap_err()
            .into_iter()
            .map(|p| (p.line, p.text))
            .collect()
    }

    fn one(outline: &str) -> String {
        let e = errors(outline);
        assert_eq!(e.len(), 1, "{e:?}");
        e[0].1.clone()
    }

    #[test]
    fn the_adr_example_parses() {
        let l = parse(EXAMPLE).unwrap();
        assert_eq!(l.len(), 11);
        assert!(l[0].link && !l[0].keep_memory);
        assert_eq!(l[1].job.as_deref(), Some("Head of legal"));
        assert_eq!(l[1].company.as_deref(), Some("Acme"));
        assert_eq!(l[1].key.as_deref(), Some("csv:12"));
        let t = &l[3];
        assert_eq!((t.parent, t.status), (Some(2), Some(Status::Active)));
        assert_eq!(t.person.as_deref(), Some("Marie Dubois"));
        assert_eq!(t.key.as_deref(), Some("todo:TODO.md:4"));
        assert!(t.state.as_deref().unwrap().ends_with("WAL test."));
        assert_eq!(l[4].parent, Some(3));
        let (kind, date) = l[5].entry.unwrap();
        assert_eq!(
            (kind, date.to_string().as_str()),
            (EntryKind::Decision, "2026-10-02")
        );
        assert!(l[5].title().ends_with("(from notes.md, Alexandre)"));
        assert_eq!(l[7].file.as_deref(), Some("docs/storage.md"));
        assert_eq!(l[10].level, Some(Level::Project));
        assert!(l[10].body.as_deref().unwrap().contains("--workspace"));
    }

    #[test]
    fn references_and_settlements_parse() {
        let l = parse(
            "epic = E-5 [gh#1]\n  topic = [gh#2]\n    memory \"A\" · keep · supersedes K-4, K-5\n      summary: s\n      > b\nproject \"x\"",
        );
        // The project is not the first line.
        assert!(l.unwrap_err()[0].text.contains("first line"));
        let l = parse(
            "epic = e-5 [gh#1]\n  topic = [gh#2]\n    memory \"A\" · keep · supersedes K-4, K-5\n      summary: s\n      > b",
        )
        .unwrap();
        assert_eq!(l[0].head, Head::Id(5));
        assert_eq!(
            (&l[1].head, l[1].key.as_deref()),
            (&Head::Key, Some("gh#2"))
        );
        assert_eq!((l[2].keep, l[2].supersedes.clone()), (true, vec![4, 5]));
        assert_eq!(
            parse("note \"a \\\"b\\\" c\"").unwrap()[0].title(),
            "a \"b\" c"
        );
    }

    #[test]
    fn every_rule_refuses_with_its_line() {
        assert_eq!(errors("topic \"a\"\nfeature \"b\"")[0].0, 2);
        assert!(one("feature \"b\"").contains("unknown kind"));
        assert!(one("topic a").contains("double quotes"));
        assert!(one("topic \"a").contains("closing quote"));
        assert!(one("topic \"\"").contains("empty"));
        assert!(one("topic \"a\" active").contains("properties"));
        assert!(one("topic \"a\" · someday").contains("no property"));
        assert!(one("topic \"a\" · active · done").contains("twice"));
        assert!(one("topic \"a\" · due 2027-13-01").contains("not a date"));
        assert!(one("topic \"a\" · due tomorrow").contains("not a date"));
        assert!(one("topic \"a\" · report").contains("no property"));
        assert!(one("note \"a\" · due 2027-01-01").contains("no property"));
        assert!(one("epic \"a\"\n  epic \"b\"").contains("top level"));
        assert!(one("question \"a\"").contains("under a topic or an epic"));
        assert!(one("epic \"a\"\n  entry progress 2026-01-01: x").contains("under a topic"));
        assert!(one("topic \"a\"\n  entry system 2026-01-01: x").contains("an entry is"));
        assert!(one("topic \"a\"\n  entry progress 2026-01-01 x").contains("an entry is"));
        assert!(one("topic \"a\"\n  entry progress 2026-01-01:").contains("an entry is"));
        assert!(one("topic \"a\"\n   > x").contains("two spaces"));
        assert!(one("topic \"a\"\n\t> x").contains("tabs"));
        assert!(one("topic \"a\"\n> x").contains("right under"));
        assert!(one("topic \"a\"\n    topic \"b\"").contains("more than one level"));
        assert!(one("topic \"a\"\n  summary: x").contains("takes no"));
        assert!(one("topic = T-3\n  > x").contains("takes no"));
        assert!(one("topic \"a\"\n  state: x\n  state: y").contains("twice"));
        assert!(one("topic \"a\"\n  state:").contains("empty"));
        assert!(one("project = P-3 [x]").contains("cannot be adopted"));
        assert!(one("project = [x]").contains("cannot be adopted"));
        assert!(one("topic = E-3 [x]").contains("T-n"));
        assert!(one("topic =").contains("id or a [key]"));
        assert!(one("topic \"a\" []").contains("empty key"));
        assert!(one("topic \"a\" [~x]").contains("cannot start"));
        assert!(one("topic \"a\" [x]\ntopic \"b\" [x]").contains("line 1"));
        assert!(one("memory \"a\"\n  > b").contains("summary"));
        assert!(one("memory \"a\"\n  summary: b").contains("text is missing"));
        assert!(one("memory \"a\" · file x.md\n  summary: b\n  > c").contains("no property"));
        assert!(one("doc \"a\" · file x.md\n  summary: b\n  > c").contains("not both"));
        assert!(one("doc \"a\" · secrets checked\n  summary: b\n  > c").contains("goes with file"));
        assert!(one("memory \"a\" · supersedes T-4\n  summary: b\n  > c").contains("K ids"));
        assert!(one("project \"a\" · link forever").contains("keep-memory"));
        assert!(one("").contains("empty"));
        // One bad line is reported once, not for what is under it.
        assert_eq!(
            errors("epik \"a\"\n  > x\n  topic \"b\"\n    state: y").len(),
            1
        );
    }

    #[test]
    fn the_limits_hold_at_their_edge() {
        let title = |n: usize| "a".repeat(n);
        for (max, line) in [
            (120, "topic \"X\""),
            (1_500, "note \"X\""),
            (80, "contact \"X\""),
            (80, "contact \"Marie\" · X"),
            (300, "topic \"t\"\n  question \"X\""),
            (1_500, "topic \"t\"\n  entry progress 2026-01-01: X"),
            (2_000, "topic \"t\"\n  > X"),
            (600, "topic \"t\"\n  state: X"),
            (120, "memory \"t\"\n  summary: X\n  > b"),
            (800, "memory \"t\"\n  summary: s\n  > X"),
            (16_000, "doc \"t\"\n  summary: s\n  > X"),
            (60, "topic \"t\" [X]"),
        ] {
            assert!(
                parse(&line.replace('X', &title(max))).is_ok(),
                "{line} {max}"
            );
            let e = one(&line.replace('X', &title(max + 1)));
            assert!(e.contains(&max.to_string()), "{line}: {e}");
        }
        assert!(parse(&"topic \"t\"\n".repeat(150)).is_ok());
        assert!(one(&"topic \"t\"\n".repeat(151)).contains("150"));
        assert!(one(&"a".repeat(24_001)).contains("24000"));
    }
}
