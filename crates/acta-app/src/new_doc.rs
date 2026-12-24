//! "New document from file..." (docs/design/components-knowledge.md 5): what
//! a chosen `.md` or `.txt` file gives the document editor. No GPUI here:
//! the page is `kb_page.rs`, the command `shell_new_doc.rs`.

use std::io::Read as _;
use std::path::Path;

/// The largest file a document is made from.
pub const MAX_BYTES: u64 = 1024 * 1024;
/// The longest title taken from a file.
const TITLE_MAX: usize = 120;

/// Why a file gives no document.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Refusal {
    NotText,
    TooLarge(u64),
    Unreadable,
}

/// The title and the body a file gives.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FromFile {
    pub title: String,
    pub body: String,
}

/// Reads `path`; not on the UI thread. Only a regular file is opened (a
/// pipe or a device would never end).
pub fn read(path: &Path) -> Result<FromFile, Refusal> {
    let unreadable = |_: std::io::Error| Refusal::Unreadable;
    if !std::fs::metadata(path).map_err(unreadable)?.is_file() {
        return Err(Refusal::Unreadable);
    }
    let file = std::fs::File::open(path).map_err(unreadable)?;
    let mut head = Vec::new();
    (&file)
        .take(acta_core::files::SNIFF_BYTES as u64)
        .read_to_end(&mut head)
        .map_err(unreadable)?;
    if !acta_core::repo::text::sniff_text(&head).1 {
        return Err(Refusal::NotText);
    }
    let size = file.metadata().map_err(unreadable)?.len();
    if size > MAX_BYTES {
        return Err(Refusal::TooLarge(size));
    }
    let mut bytes = head;
    (&file)
        .take(MAX_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(unreadable)?;
    if bytes.len() as u64 > MAX_BYTES {
        return Err(Refusal::TooLarge(bytes.len() as u64));
    }
    let text = String::from_utf8(bytes).map_err(|_| Refusal::NotText)?;
    let stem = path
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default();
    Ok(split(text.strip_prefix('\u{feff}').unwrap_or(&text), &stem))
}

/// The first line is the title when it is a level-1 heading, and leaves the
/// body with the blank lines after it (the mirror of "Save as file..."):
/// otherwise the file's name is, and the body is the whole text.
fn split(text: &str, stem: &str) -> FromFile {
    let (first, rest) = text.split_once('\n').unwrap_or((text, ""));
    let heading = first
        .strip_prefix("# ")
        .map(str::trim)
        .filter(|t| !t.is_empty());
    let Some(title) = heading else {
        return FromFile {
            title: cut(stem),
            body: text.to_owned(),
        };
    };
    let mut body = rest;
    while let Some((line, after)) = body.split_once('\n')
        && line.trim().is_empty()
    {
        body = after;
    }
    if body.trim().is_empty() {
        body = "";
    }
    FromFile {
        title: cut(title),
        body: body.to_owned(),
    }
}

/// At most [`TITLE_MAX`] characters, cut at a word.
fn cut(title: &str) -> String {
    let title = title.trim();
    if title.chars().count() <= TITLE_MAX {
        return title.to_owned();
    }
    // One more, so that a word ending exactly at the limit is kept.
    let head: String = title.chars().take(TITLE_MAX + 1).collect();
    match head.rfind(char::is_whitespace) {
        Some(at) if at > 0 => head[..at].trim_end().to_owned(),
        _ => title.chars().take(TITLE_MAX).collect(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn doc(title: &str, body: &str) -> FromFile {
        FromFile {
            title: title.into(),
            body: body.into(),
        }
    }

    #[test]
    fn a_first_level_one_heading_is_the_title_and_leaves_the_body() {
        assert_eq!(
            split("# Plan\n\n \nOne\n\nTwo\n", "notes"),
            doc("Plan", "One\n\nTwo\n")
        );
        assert_eq!(split("# Plan\r\n\r\nOne\r\n", "n"), doc("Plan", "One\r\n"));
        assert_eq!(split("# Plan", "n"), doc("Plan", ""));
        assert_eq!(split("# Plan\n  ", "n"), doc("Plan", ""));
    }

    #[test]
    fn without_one_the_file_name_is_and_the_body_is_whole() {
        for text in [
            "One\n# Two\n",
            "## Two\nx",
            "#tag\nx",
            "\n# Late\n",
            "# \nx",
        ] {
            assert_eq!(split(text, "notes"), doc("notes", text));
        }
    }

    #[test]
    fn a_long_title_is_cut_at_a_word() {
        let long = "word ".repeat(40);
        let title = cut(&long);
        assert!(title.chars().count() <= TITLE_MAX && title.ends_with("word"));
        assert_eq!(cut(&"é".repeat(200)).chars().count(), TITLE_MAX);
        let exact = format!("{} b", "a".repeat(TITLE_MAX));
        assert_eq!(cut(&exact), "a".repeat(TITLE_MAX));
    }

    #[test]
    fn a_file_is_text_of_at_most_a_megabyte() {
        let dir = tempfile::tempdir().unwrap();
        let file = |name: &str, bytes: &[u8]| {
            let path = dir.path().join(name);
            std::fs::write(&path, bytes).unwrap();
            read(&path)
        };
        assert_eq!(file("a.md", b"\xEF\xBB\xBF# T\nBody"), Ok(doc("T", "Body")));
        assert_eq!(file("b.txt", b"a\0b"), Err(Refusal::NotText));
        // Not UTF-8 past the part looked at first.
        let mut late = vec![b'a'; acta_core::files::SNIFF_BYTES + 10];
        late.push(0xff);
        late.push(b'a');
        assert_eq!(file("c.txt", &late), Err(Refusal::NotText));
        let big = vec![b'a'; MAX_BYTES as usize + 1];
        assert_eq!(file("d.txt", &big), Err(Refusal::TooLarge(MAX_BYTES + 1)));
        assert!(file("e.txt", &big[1..]).is_ok());
        assert_eq!(read(dir.path()), Err(Refusal::Unreadable));
        assert_eq!(read(&dir.path().join("none")), Err(Refusal::Unreadable));
    }
}
