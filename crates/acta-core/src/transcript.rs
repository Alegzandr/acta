//! Meeting transcripts in, one normalised text out (ADR 0016, 2).
//!
//! Pure functions, no storage: the app's "Add a transcript" dialog and the
//! CLI hand bytes or pasted text here, and the store keeps what comes out.
//! Every format ends as lines of the same shape:
//!
//! ```text
//! [00:01:02] Alexandre Martin: Good morning everyone.
//! ```
//!
//! The time is a plain prefix (`[hh:mm:ss]`, kept when the source has one),
//! then the speaker when known. Consecutive cues of one speaker merge into
//! one line under the first cue's time; cue numbers, cue settings, styling
//! and `NOTE` / `STYLE` / `REGION` blocks are dropped. Blank lines go.
//!
//! Formats: WebVTT (Teams with `<v Speaker>` voice tags, Zoom and Meet with
//! `Speaker: text` cues), SubRip, plain text and Markdown (the usual export
//! shapes: `Name  0:03` or `[Name] 14:02:11` header lines, `00:05:00` time
//! lines, `Name: text` lines) and Word (`.docx`, its paragraphs' text only,
//! read with a small zip reader and `miniz_oxide`; then as plain text).
//! Inputs, lines and characters are capped; over a cap is refused, never
//! cut silently.

use std::fmt;

/// The largest file read (a `.docx` may carry pictures we skip).
pub const MAX_FILE_BYTES: usize = 10 * 1024 * 1024;
/// The largest text (pasted, or a text file's bytes, or a `.docx`'s XML
/// once inflated).
pub const MAX_TEXT_BYTES: usize = 5 * 1024 * 1024;
/// Normalised lines kept: a three-hour meeting is about 2,000.
pub const MAX_LINES: usize = 20_000;
/// Characters of the normalised text.
pub const MAX_CHARS: usize = 1_000_000;
/// A merged line stops growing here; the speaker's next cue starts a line.
pub const MERGE_CHARS: usize = 2_000;
/// Speaker names longer than this are not names.
const NAME_MAX: usize = 40;
/// Distinct speakers reported back.
const SPEAKERS_MAX: usize = 50;

/// A source format, from the file name's extension.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Format {
    Vtt,
    Srt,
    Txt,
    Md,
    Docx,
}

impl Format {
    /// The format of a file name, by extension (any case).
    pub fn from_name(name: &str) -> Option<Format> {
        let ext = name.rsplit_once('.')?.1.to_ascii_lowercase();
        Some(match ext.as_str() {
            "vtt" => Format::Vtt,
            "srt" => Format::Srt,
            "txt" | "text" => Format::Txt,
            "md" | "markdown" => Format::Md,
            "docx" => Format::Docx,
            _ => return None,
        })
    }

    /// The extensions the import accepts, for a file dialog's filter.
    pub const EXTENSIONS: [&'static str; 5] = ["vtt", "srt", "txt", "md", "docx"];
}

/// What a parse gives: the normalised text and what the dialog proposes.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Parsed {
    /// Lines of `[hh:mm:ss] Speaker: text`, joined by `\n`, no blank line.
    pub text: String,
    pub lines: usize,
    /// Distinct speaker names, in order of first appearance (at most 50):
    /// the dialog matches them to contacts to propose participants.
    pub speakers: Vec<String>,
}

/// Why a transcript cannot be read. The texts are the human's (the CLI
/// prints them; the app has its own catalogue rows).
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ParseError {
    /// The extension is not one of [`Format::EXTENSIONS`].
    Unsupported,
    TooLarge {
        bytes: usize,
        limit: usize,
    },
    TooManyLines {
        lines: usize,
        limit: usize,
    },
    TooLong {
        chars: usize,
        limit: usize,
    },
    /// A `.docx` whose text, once unpacked, is over [`MAX_TEXT_BYTES`]
    /// (a small file can hold a very large text).
    TooLargeUnpacked {
        limit: usize,
    },
    /// No text once normalised.
    Empty,
    /// A `.docx` that is not a readable Word document.
    BadDocx,
}

impl fmt::Display for ParseError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            ParseError::Unsupported => {
                write!(
                    f,
                    "this file type cannot be read; use .vtt, .srt, .txt, .md or .docx"
                )
            }
            ParseError::TooLarge { bytes, limit } => write!(
                f,
                "the file is {} KB; the limit is {} KB",
                bytes / 1024,
                limit / 1024
            ),
            ParseError::TooManyLines { lines, limit } => {
                write!(f, "the transcript has {lines} lines; the limit is {limit}")
            }
            ParseError::TooLong { chars, limit } => {
                write!(
                    f,
                    "the transcript has {chars} characters; the limit is {limit}"
                )
            }
            ParseError::TooLargeUnpacked { limit } => write!(
                f,
                "the document's text is too large once unpacked; the limit is {} KB",
                limit / 1024
            ),
            ParseError::Empty => write!(f, "there is no text in it"),
            ParseError::BadDocx => write!(f, "this is not a readable Word document"),
        }
    }
}

impl std::error::Error for ParseError {}

/// Reads an imported file, by its name's extension.
pub fn parse_file(name: &str, bytes: &[u8]) -> Result<Parsed, ParseError> {
    let format = Format::from_name(name).ok_or(ParseError::Unsupported)?;
    if bytes.len() > MAX_FILE_BYTES {
        return Err(ParseError::TooLarge {
            bytes: bytes.len(),
            limit: MAX_FILE_BYTES,
        });
    }
    if format == Format::Docx {
        let text = docx_text(bytes)?;
        return normalise(&text, Format::Txt);
    }
    if bytes.len() > MAX_TEXT_BYTES {
        return Err(ParseError::TooLarge {
            bytes: bytes.len(),
            limit: MAX_TEXT_BYTES,
        });
    }
    normalise(&decode(bytes), format)
}

/// Reads pasted text: a pasted VTT or SRT is recognised by its shape.
pub fn parse_pasted(text: &str) -> Result<Parsed, ParseError> {
    if text.len() > MAX_TEXT_BYTES {
        return Err(ParseError::TooLarge {
            bytes: text.len(),
            limit: MAX_TEXT_BYTES,
        });
    }
    normalise(text, sniff(text))
}

/// UTF-8 (a BOM dropped), else UTF-16 with a BOM, else Windows-1252: what
/// meeting tools and editors write.
fn decode(bytes: &[u8]) -> String {
    if let Some(rest) = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]) {
        return String::from_utf8_lossy(rest).into_owned();
    }
    let utf16 = |rest: &[u8], le: bool| {
        let units: Vec<u16> = rest
            .as_chunks::<2>()
            .0
            .iter()
            .map(|&c| {
                if le {
                    u16::from_le_bytes(c)
                } else {
                    u16::from_be_bytes(c)
                }
            })
            .collect();
        String::from_utf16_lossy(&units)
    };
    if let Some(rest) = bytes.strip_prefix(&[0xFF, 0xFE]) {
        return utf16(rest, true);
    }
    if let Some(rest) = bytes.strip_prefix(&[0xFE, 0xFF]) {
        return utf16(rest, false);
    }
    match std::str::from_utf8(bytes) {
        Ok(s) => s.to_owned(),
        // Latin-1 is a close enough stand-in for Windows-1252 here: the
        // letters of names and words map the same.
        Err(_) => bytes.iter().map(|&b| b as char).collect(),
    }
}

/// The shape of pasted text.
fn sniff(text: &str) -> Format {
    let mut lines = text.lines().map(str::trim).filter(|l| !l.is_empty());
    let first = lines.next().unwrap_or("").trim_start_matches('\u{feff}');
    if first.starts_with("WEBVTT") {
        return Format::Vtt;
    }
    let second = lines.next().unwrap_or("");
    if first.chars().all(|c| c.is_ascii_digit()) && cue_times(second).is_some() {
        return Format::Srt;
    }
    if cue_times(first).is_some() {
        return Format::Vtt;
    }
    Format::Txt
}

/// One utterance before merging.
#[derive(Debug)]
struct Cue {
    time: Option<u32>,
    speaker: Option<String>,
    text: String,
}

/// Collects cues, merging a speaker's consecutive ones, under the caps.
struct Out {
    lines: Vec<Cue>,
    speakers: Vec<String>,
    /// Characters of the rendered text so far, newlines included.
    chars: usize,
    /// Set once a cap is passed: parsing stops there.
    over: Option<ParseError>,
}

impl Out {
    fn new() -> Self {
        Out {
            lines: Vec::new(),
            speakers: Vec::new(),
            chars: 0,
            over: None,
        }
    }

    /// Whether a cap was passed; the callers stop reading then.
    fn full(&self) -> bool {
        self.over.is_some()
    }

    fn push(&mut self, cue: Cue) {
        if self.full() {
            return;
        }
        let text = collapse(&cue.text);
        if text.is_empty() {
            return;
        }
        if let Some(s) = &cue.speaker
            && self.speakers.len() < SPEAKERS_MAX
            && !self.speakers.iter().any(|x| x == s)
        {
            self.speakers.push(s.clone());
        }
        if let Some(last) = self.lines.last_mut()
            && cue.speaker.is_some()
            && last.speaker == cue.speaker
            && last.text.len() + text.len() < MERGE_CHARS
        {
            last.text.push(' ');
            last.text.push_str(&text);
            if last.time.is_none() {
                last.time = cue.time;
            }
            self.chars += 1 + text.chars().count();
            self.check();
            return;
        }
        let cue = Cue {
            time: cue.time,
            speaker: cue.speaker,
            text,
        };
        self.chars += render_line(&cue).chars().count() + usize::from(!self.lines.is_empty());
        self.lines.push(cue);
        self.check();
    }

    /// Refuses as soon as a cap is passed, so a huge input never builds
    /// a huge output first.
    fn check(&mut self) {
        if self.lines.len() > MAX_LINES {
            self.over = Some(ParseError::TooManyLines {
                lines: self.lines.len(),
                limit: MAX_LINES,
            });
        } else if self.chars > MAX_CHARS {
            self.over = Some(ParseError::TooLong {
                chars: self.chars,
                limit: MAX_CHARS,
            });
        }
    }

    fn finish(self) -> Result<Parsed, ParseError> {
        if let Some(e) = self.over {
            return Err(e);
        }
        if self.lines.len() > MAX_LINES {
            return Err(ParseError::TooManyLines {
                lines: self.lines.len(),
                limit: MAX_LINES,
            });
        }
        let lines: Vec<String> = self.lines.iter().map(render_line).collect();
        let text = lines.join("\n");
        let chars = text.chars().count();
        if chars > MAX_CHARS {
            return Err(ParseError::TooLong {
                chars,
                limit: MAX_CHARS,
            });
        }
        if text.is_empty() {
            return Err(ParseError::Empty);
        }
        Ok(Parsed {
            lines: lines.len(),
            text,
            speakers: self.speakers,
        })
    }
}

/// One normalised line taken apart for display (the app's speaker
/// column): its `hh:mm:ss` when it has one, its speaker when it names one,
/// and the words. The inverse of how lines are written.
pub fn split_line(line: &str) -> (Option<&str>, Option<&str>, &str) {
    let mut rest = line;
    let mut time = None;
    let b = line.as_bytes();
    if b.len() >= 11
        && b[0] == b'['
        && b[9] == b']'
        && b[10] == b' '
        && b[3] == b':'
        && b[6] == b':'
        && [1, 2, 4, 5, 7, 8].iter().all(|i| b[*i].is_ascii_digit())
    {
        time = Some(&line[1..9]);
        rest = &line[11..];
    }
    if let Some((name, words)) = rest.split_once(": ")
        && looks_like_name(name)
        && name.trim() == name
    {
        return (time, Some(name), words);
    }
    (time, None, rest)
}

/// Every line of a normalised text taken apart as [`split_line`] does,
/// and more: a `Name: ` prefix that does not read as a name (a Teams
/// "(Guest)", an e-mail address, a user name in lower case) is a speaker
/// when it opens at least two lines, as the parsers wrote it.
pub fn split_lines(text: &str) -> Vec<(Option<&str>, Option<&str>, &str)> {
    let lines: Vec<(Option<&str>, Option<&str>, &str)> = text.lines().map(split_line).collect();
    let prefix = |rest: &str| -> Option<usize> {
        let (name, _) = rest.split_once(": ")?;
        (!name.contains(':') && clean_name(name).as_deref() == Some(name)).then_some(name.len())
    };
    let mut counts: std::collections::HashMap<&str, usize> = std::collections::HashMap::new();
    for (_, speaker, rest) in &lines {
        if speaker.is_none()
            && let Some(n) = prefix(rest)
        {
            *counts.entry(&rest[..n]).or_default() += 1;
        }
    }
    lines
        .into_iter()
        .map(|(time, speaker, rest)| {
            if speaker.is_none()
                && let Some(n) = prefix(rest)
                && counts.get(&rest[..n]).is_some_and(|c| *c >= 2)
            {
                return (time, Some(&rest[..n]), &rest[n + 2..]);
            }
            (time, speaker, rest)
        })
        .collect()
}

fn render_line(c: &Cue) -> String {
    let mut s = String::new();
    if let Some(t) = c.time {
        s.push_str(&format!(
            "[{:02}:{:02}:{:02}] ",
            t / 3600,
            t / 60 % 60,
            t % 60
        ));
    }
    if let Some(sp) = &c.speaker {
        s.push_str(sp);
        s.push_str(": ");
    }
    s.push_str(&c.text);
    s
}

/// Whitespace runs to one space, control characters out.
fn collapse(text: &str) -> String {
    text.split(|c: char| c.is_whitespace() || c.is_control())
        .filter(|w| !w.is_empty())
        .collect::<Vec<_>>()
        .join(" ")
}

fn normalise(text: &str, format: Format) -> Result<Parsed, ParseError> {
    let text = text.trim_start_matches('\u{feff}');
    // Line endings: \r\n, \r and \n alike.
    let text = text.replace("\r\n", "\n").replace('\r', "\n");
    let mut out = Out::new();
    match format {
        Format::Vtt | Format::Srt => cues(&text, &mut out),
        Format::Txt | Format::Docx => plain(&text, false, &mut out),
        Format::Md => plain(&text, true, &mut out),
    }
    out.finish()
}

// ---- WebVTT and SubRip ----

/// `00:01:02.345 --> 00:01:04.000 align:start`: the start in seconds.
fn cue_times(line: &str) -> Option<u32> {
    let (start, rest) = line.split_once("-->")?;
    // The end must be a time too, so prose with an arrow is not a cue.
    let end = rest.split_whitespace().next()?;
    parse_time(end)?;
    parse_time(start.trim())
}

/// `hh:mm:ss.ttt`, `mm:ss.ttt`, `h:mm:ss,ttt` or without fraction: seconds.
fn parse_time(t: &str) -> Option<u32> {
    let t = t.trim();
    let main = t.split(['.', ',']).next()?;
    let parts: Vec<&str> = main.split(':').collect();
    if parts.len() < 2 || parts.len() > 3 {
        return None;
    }
    let mut n = 0u32;
    for (i, p) in parts.iter().enumerate() {
        if p.is_empty() || p.len() > 2 && i > 0 || !p.chars().all(|c| c.is_ascii_digit()) {
            return None;
        }
        let v: u32 = p.parse().ok()?;
        if i > 0 && v >= 60 {
            return None;
        }
        n = n.checked_mul(60)?.checked_add(v)?;
    }
    Some(n)
}

/// VTT and SRT: blocks separated by blank lines; a block with a time line
/// is a cue, its following lines the payload. Header, `NOTE`, `STYLE` and
/// `REGION` blocks have none and are skipped.
fn cues(text: &str, out: &mut Out) {
    let mut time: Option<u32> = None;
    let mut payload: Vec<&str> = Vec::new();
    for raw in text.lines() {
        if out.full() {
            return;
        }
        let l = raw.trim();
        // A line blank once trimmed (spaces, tabs) ends a block.
        if l.is_empty() {
            cue(time.take(), &mut payload, out);
            continue;
        }
        // A time line starts a cue, even with no blank line before it;
        // a number just before it is the next cue's, not this one's text.
        if let Some(t) = cue_times(l) {
            if payload
                .last()
                .is_some_and(|p| p.chars().all(|c| c.is_ascii_digit()))
            {
                payload.pop();
            }
            cue(time.take(), &mut payload, out);
            time = Some(t);
            continue;
        }
        // Outside a cue: the header, NOTE, STYLE and REGION blocks, cue ids.
        if time.is_some() {
            payload.push(l);
        }
    }
    cue(time, &mut payload, out);
}

/// One cue's payload into `out`, by voice; clears the payload.
fn cue(time: Option<u32>, payload: &mut Vec<&str>, out: &mut Out) {
    let text = payload.join("\n");
    payload.clear();
    let Some(time) = time else {
        return;
    };
    for (speaker, text) in voices(&text) {
        let (speaker, text) = match speaker {
            Some(s) => (Some(s), text),
            None => match speaker_prefix(&text) {
                Some((s, rest)) => (Some(s), rest.to_owned()),
                None => (None, text),
            },
        };
        out.push(Cue {
            time: Some(time),
            speaker,
            text,
        });
    }
}

/// A cue payload split by voice: `<v Alexandre>Hi</v> <v Marie>Hello`
/// gives two parts; text outside any voice has none. Other tags (`<c>`,
/// `<i>`, `<b>`, `<u>`, `<lang>`, `<ruby>`, inline times) are dropped
/// and their text kept; entities decoded.
fn voices(payload: &str) -> Vec<(Option<String>, String)> {
    let mut parts: Vec<(Option<String>, String)> = vec![(None, String::new())];
    let mut rest = payload;
    while let Some(open) = rest.find('<') {
        parts
            .last_mut()
            .expect("never empty")
            .1
            .push_str(&rest[..open]);
        let after = &rest[open + 1..];
        let Some(close) = after.find('>') else {
            // No tag closes after this `<`: the rest is text. (Searching
            // again from the next `<` would be quadratic.)
            let last = &mut parts.last_mut().expect("never empty").1;
            last.push('<');
            last.push_str(after);
            rest = "";
            break;
        };
        let tag = &after[..close];
        rest = &after[close + 1..];
        if let Some(v) = tag
            .strip_prefix('v')
            .filter(|v| v.starts_with(' ') || v.starts_with('.') || v.starts_with('\t'))
        {
            // `<v.class Name>`: the classes before the first space.
            let name = v.split_once([' ', '\t']).map_or("", |(_, n)| n);
            let name = clean_name(&unescape(name));
            parts.push((name, String::new()));
        } else if tag == "/v" {
            parts.push((None, String::new()));
        }
    }
    parts.last_mut().expect("never empty").1.push_str(rest);
    parts
        .into_iter()
        .map(|(s, t)| (s, unescape(&t)))
        .filter(|(_, t)| !t.trim().is_empty())
        .collect()
}

/// `&amp;`, `&lt;`, `&gt;`, `&quot;`, `&apos;`, `&nbsp;`, `&#38;`, `&#x26;`.
fn unescape(text: &str) -> String {
    if !text.contains('&') {
        return text.to_owned();
    }
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(i) = rest.find('&') {
        out.push_str(&rest[..i]);
        let after = &rest[i + 1..];
        // The longest entity is 10 bytes before its `;`; looking further
        // would make a text of `&` quadratic.
        let end = after.as_bytes().iter().take(11).position(|&b| b == b';');
        let decoded = end.and_then(|e| {
            let name = &after[..e];
            let c = match name {
                "amp" => '&',
                "lt" => '<',
                "gt" => '>',
                "quot" => '"',
                "apos" => '\'',
                "nbsp" => ' ',
                n if n.starts_with("#x") || n.starts_with("#X") => {
                    char::from_u32(u32::from_str_radix(&n[2..], 16).ok()?)?
                }
                n if n.starts_with('#') => char::from_u32(n[1..].parse().ok()?)?,
                _ => return None,
            };
            Some((c, e))
        });
        match decoded {
            Some((c, e)) => {
                out.push(c);
                rest = &after[e + 1..];
            }
            None => {
                out.push('&');
                rest = after;
            }
        }
    }
    out.push_str(rest);
    out
}

/// A speaker name as kept: one line, trimmed, at most 40 characters.
fn clean_name(name: &str) -> Option<String> {
    let n = collapse(name);
    let n = n.trim_matches(|c: char| c == '*' || c == '_' || c.is_whitespace());
    (!n.is_empty() && n.chars().count() <= NAME_MAX).then(|| n.to_owned())
}

/// Whether a text reads as a person's name: one to five words, each
/// starting with a letter, no digits, no sentence punctuation. `Speaker 1`
/// (Zoom's and Otter's unnamed speakers) also counts.
fn looks_like_name(name: &str) -> bool {
    let n = name.trim();
    if n.is_empty() || n.chars().count() > NAME_MAX {
        return false;
    }
    let words: Vec<&str> = n.split_whitespace().collect();
    if words.is_empty() || words.len() > 5 {
        return false;
    }
    if words.len() == 2
        && words[0].eq_ignore_ascii_case("speaker")
        && words[1].chars().all(|c| c.is_ascii_digit())
    {
        return true;
    }
    let bad = |c: char| c.is_ascii_digit() || "?!;:/\\()[]{}<>=+\"#@*".contains(c);
    if n.chars().any(bad) {
        return false;
    }
    // Names start with a capital in every tool's export; prose words
    // ("note", "update") usually do not.
    words.iter().all(|w| {
        w.chars()
            .next()
            .is_some_and(|c| c.is_alphabetic() && (c.is_uppercase() || !c.is_lowercase()))
            || matches!(
                *w,
                "de" | "du" | "des" | "la" | "le" | "van" | "von" | "da" | "di"
            )
    })
}

/// `Alexandre Martin: text` into the name and the text.
fn speaker_prefix(text: &str) -> Option<(String, &str)> {
    let (name, rest) = text.split_once(':')?;
    // `https://...`, `10:30` and the like are not speakers.
    if rest.starts_with("//") || rest.chars().next().is_some_and(|c| c.is_ascii_digit()) {
        return None;
    }
    let name = name.trim().trim_matches('*').trim();
    if !looks_like_name(name) {
        return None;
    }
    Some((clean_name(name)?, rest.trim_start_matches('*').trim()))
}

// ---- plain text, Markdown and Word ----

/// A line that only holds a time: `00:05:00`, `5:00`, `(00:05)`, `[1:02:03]`.
fn time_only(line: &str) -> Option<u32> {
    let t = line.trim().trim_matches(['[', ']', '(', ')']);
    parse_time(t)
}

/// A header line: a speaker and a time with no text, as Teams (`Alexandre
/// Martin   0:03`), Otter (`Alexandre Martin  0:03`) and Zoom's saved
/// transcript (`[Alexandre Martin] 14:02:11`) write them.
fn header(line: &str) -> Option<(String, u32)> {
    let l = line.trim();
    let (name, time) = l.rsplit_once(char::is_whitespace)?;
    let t = time_only(time)?;
    let name = name.trim().trim_matches(['[', ']']).trim();
    // Teams' docx sometimes puts "Alexandre Martin started transcription".
    looks_like_name(name).then_some(())?;
    Some((clean_name(name)?, t))
}

/// `[00:01:02] Name: text`, `00:01:02 Name: text`, `(1:02) Name: text`:
/// a leading time and the rest.
fn leading_time(line: &str) -> Option<(u32, &str)> {
    let l = line.trim_start();
    let (head, rest) = if let Some(r) = l.strip_prefix('[') {
        let (h, rest) = r.split_once(']')?;
        (h, rest)
    } else if let Some(r) = l.strip_prefix('(') {
        let (h, rest) = r.split_once(')')?;
        (h, rest)
    } else {
        l.split_once(char::is_whitespace)?
    };
    let t = parse_time(head)?;
    let rest = rest
        .trim_start()
        .trim_start_matches(['-', '|'])
        .trim_start();
    Some((t, rest))
}

/// Markdown dressing a transcript line may carry: list markers, quote
/// markers, headings and bold names (`**Alexandre:** text`).
fn strip_md(line: &str) -> String {
    let mut l = line.trim();
    for p in ["- ", "* ", "+ ", "> "] {
        if let Some(r) = l.strip_prefix(p) {
            l = r.trim_start();
        }
    }
    let l = l.trim_start_matches('#').trim_start();
    // `**Alexandre:**` and `**Alexandre**:` both become `Alexandre:`.
    l.replacen(":**", "**:", 1).replacen("**", "", 2)
}

fn plain(text: &str, markdown: bool, out: &mut Out) {
    // The speaker a header line set, for the text lines under it.
    let mut current: Option<(String, Option<u32>)> = None;
    let mut time: Option<u32> = None;
    for raw in text.lines() {
        if out.full() {
            return;
        }
        let line = if markdown {
            strip_md(raw)
        } else {
            raw.trim().to_owned()
        };
        let line = line.trim();
        if line.is_empty() {
            continue;
        }
        if markdown && (line.starts_with("```") || line == "---" || line == "***") {
            continue;
        }
        if let Some((name, t)) = header(line) {
            current = Some((name, Some(t)));
            time = Some(t);
            continue;
        }
        if let Some(t) = time_only(line) {
            time = Some(t);
            continue;
        }
        if let Some(n) = line
            .strip_prefix('[')
            .and_then(|r| r.strip_suffix(']'))
            .and_then(clean_name)
            .filter(|n| looks_like_name(n))
        {
            // `[Alexandre Martin]` alone on its line.
            current = Some((n, time));
            continue;
        }
        let (t, rest) = match leading_time(line) {
            Some((t, rest)) => (Some(t), rest),
            None => (None, line),
        };
        if let Some((speaker, said)) = speaker_prefix(rest) {
            current = None;
            out.push(Cue {
                time: t.or(time.take()),
                speaker: Some(speaker),
                text: said.to_owned(),
            });
            continue;
        }
        match &mut current {
            Some((name, header_time)) => {
                let cue_time = t.or(header_time.take());
                out.push(Cue {
                    time: cue_time,
                    speaker: Some(name.clone()),
                    text: rest.to_owned(),
                });
            }
            None => out.push(Cue {
                time: t.or(time.take()),
                speaker: None,
                text: rest.to_owned(),
            }),
        }
        time = None;
    }
}

// ---- .docx ----

/// The text of a Word document's body: one line per paragraph, tabs as
/// spaces, line breaks kept. Only `word/document.xml` is read.
pub fn docx_text(bytes: &[u8]) -> Result<String, ParseError> {
    let xml = zip_entry(bytes, "word/document.xml", MAX_TEXT_BYTES * 4)?;
    let xml = String::from_utf8_lossy(&xml);
    let mut out = String::new();
    let mut rest: &str = &xml;
    let mut in_text = false;
    while let Some(open) = rest.find('<') {
        if in_text {
            out.push_str(&unescape(&rest[..open]));
        }
        let after = &rest[open + 1..];
        let Some(close) = after.find('>') else {
            break;
        };
        let tag = &after[..close];
        rest = &after[close + 1..];
        let name = tag
            .trim_start_matches('/')
            .split([' ', '/', '\t', '\n'])
            .next()
            .unwrap_or("");
        let closing = tag.starts_with('/');
        let empty = tag.ends_with('/');
        match name {
            "w:t" => in_text = !closing && !empty,
            "w:tab" if !closing => out.push(' '),
            "w:br" | "w:cr" if !closing => out.push('\n'),
            "w:p" if closing || empty => out.push('\n'),
            _ => {}
        }
        if out.len() > MAX_TEXT_BYTES {
            return Err(ParseError::TooLargeUnpacked {
                limit: MAX_TEXT_BYTES,
            });
        }
    }
    Ok(out)
}

fn u16_at(b: &[u8], at: usize) -> Option<usize> {
    Some(u16::from_le_bytes(b.get(at..at + 2)?.try_into().ok()?) as usize)
}

fn u32_at(b: &[u8], at: usize) -> Option<usize> {
    Some(u32::from_le_bytes(b.get(at..at + 4)?.try_into().ok()?) as usize)
}

/// One entry of a zip archive, inflated, at most `limit` bytes: the end
/// of central directory record, the central directory, the local header,
/// then stored or deflated data. No Zip64, no encryption (a `.docx` has
/// neither).
fn zip_entry(b: &[u8], wanted: &str, limit: usize) -> Result<Vec<u8>, ParseError> {
    const EOCD: [u8; 4] = [0x50, 0x4b, 0x05, 0x06];
    const CEN: [u8; 4] = [0x50, 0x4b, 0x01, 0x02];
    const LOC: [u8; 4] = [0x50, 0x4b, 0x03, 0x04];
    let bad = || ParseError::BadDocx;
    if b.len() < 22 {
        return Err(bad());
    }
    let from = b.len().saturating_sub(22 + 65_535);
    let eocd = (from..=b.len().saturating_sub(22))
        .rev()
        .find(|&i| b[i..i + 4] == EOCD)
        .ok_or_else(bad)?;
    let count = u16_at(b, eocd + 10).ok_or_else(bad)?;
    let mut at = u32_at(b, eocd + 16).ok_or_else(bad)?;
    for _ in 0..count {
        if b.get(at..at + 4) != Some(&CEN[..]) {
            return Err(bad());
        }
        let flags = u16_at(b, at + 8).ok_or_else(bad)?;
        let method = u16_at(b, at + 10).ok_or_else(bad)?;
        let csize = u32_at(b, at + 20).ok_or_else(bad)?;
        let usize_ = u32_at(b, at + 24).ok_or_else(bad)?;
        let nlen = u16_at(b, at + 28).ok_or_else(bad)?;
        let xlen = u16_at(b, at + 30).ok_or_else(bad)?;
        let clen = u16_at(b, at + 32).ok_or_else(bad)?;
        let local = u32_at(b, at + 42).ok_or_else(bad)?;
        let name = b.get(at + 46..at + 46 + nlen).ok_or_else(bad)?;
        at += 46 + nlen + xlen + clen;
        if name != wanted.as_bytes() {
            continue;
        }
        if flags & 1 != 0 {
            return Err(bad());
        }
        if usize_ > limit {
            return Err(ParseError::TooLargeUnpacked { limit });
        }
        if b.get(local..local + 4) != Some(&LOC[..]) {
            return Err(bad());
        }
        let lnlen = u16_at(b, local + 26).ok_or_else(bad)?;
        let lxlen = u16_at(b, local + 28).ok_or_else(bad)?;
        let start = local + 30 + lnlen + lxlen;
        let data = b.get(start..start + csize).ok_or_else(bad)?;
        return match method {
            0 => Ok(data.to_vec()),
            8 => {
                miniz_oxide::inflate::decompress_to_vec_with_limit(data, limit).map_err(|e| match e
                    .status
                {
                    miniz_oxide::inflate::TINFLStatus::HasMoreOutput => {
                        ParseError::TooLargeUnpacked { limit }
                    }
                    _ => bad(),
                })
            }
            _ => Err(bad()),
        };
    }
    Err(bad())
}

#[cfg(test)]
mod tests;
