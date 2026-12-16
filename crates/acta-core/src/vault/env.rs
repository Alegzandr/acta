//! Reading a `.env` text (components-vault.md 5, Environment variables):
//! `NAME=value` lines, `export ` dropped, `#` comments, double-quoted
//! values with escapes and single-quoted literal ones, both may span
//! lines. The values are secrets: they are held in wiped buffers and
//! never logged; a skipped line is reported by its number only.

use zeroize::Zeroizing;

use super::SecretValue;

/// The most variables an entry holds.
pub const ENV_MAX: usize = 200;

/// What a `.env` text holds.
#[derive(Debug, Default)]
pub struct EnvRead {
    /// Name and value, in the order of the text; a name given twice keeps
    /// its last value, at its first place.
    pub vars: Vec<(String, SecretValue)>,
    /// The 1-based numbers of the lines that are not variables.
    pub skipped: Vec<usize>,
    /// Names a custom field never takes ([`super::is_builtin_name`]),
    /// left out, in the order of the text.
    pub reserved: Vec<String>,
}

fn valid_name(name: &str) -> bool {
    let mut chars = name.chars();
    chars
        .next()
        .is_some_and(|c| c.is_ascii_alphabetic() || c == '_')
        && chars.all(|c| c.is_ascii_alphanumeric() || c == '_')
}

/// Reads `text` as a `.env` file.
pub fn parse_env(text: &str) -> EnvRead {
    let lines: Vec<&str> = text
        .split('\n')
        .map(|l| l.strip_suffix('\r').unwrap_or(l))
        .collect();
    let mut out = EnvRead::default();
    let mut i = 0;
    while i < lines.len() {
        let number = i + 1;
        let line = lines[i].trim_start();
        i += 1;
        if line.trim().is_empty() || line.starts_with('#') {
            continue;
        }
        let line = line
            .strip_prefix("export ")
            .map(str::trim_start)
            .unwrap_or(line);
        let Some((name, rest)) = line.split_once('=') else {
            out.skipped.push(number);
            continue;
        };
        let name = name.trim();
        if !valid_name(name) {
            out.skipped.push(number);
            continue;
        }
        let rest = rest.trim_start();
        let value = match rest.chars().next() {
            Some(q @ ('"' | '\'')) => {
                // The value runs to the closing quote, across lines. Its
                // buffer holds the rest of the text from the start, so it
                // never grows: a reallocation would leave a copy unwiped.
                let room = rest.len() + lines[i..].iter().map(|l| l.len() + 1).sum::<usize>();
                let mut value = Zeroizing::new(String::with_capacity(room));
                let mut body = &rest[1..];
                let mut closed = false;
                loop {
                    let mut chars = body.chars();
                    while let Some(c) = chars.next() {
                        if c == q {
                            closed = true;
                            break;
                        }
                        if q == '"' && c == '\\' {
                            match chars.next() {
                                Some('n') => value.push('\n'),
                                Some('r') => value.push('\r'),
                                Some('t') => value.push('\t'),
                                Some(other) => value.push(other),
                                None => value.push('\\'),
                            }
                        } else {
                            value.push(c);
                        }
                    }
                    if closed {
                        let after = chars.as_str().trim();
                        if !after.is_empty() && !after.starts_with('#') {
                            closed = false;
                        }
                        break;
                    }
                    if i >= lines.len() {
                        break;
                    }
                    value.push('\n');
                    body = lines[i];
                    i += 1;
                }
                if !closed {
                    // Only the opening line is skipped: reading goes on at
                    // the next one, so an unclosed quote takes nothing else.
                    out.skipped.push(number);
                    i = number;
                    continue;
                }
                value
            }
            _ => {
                // Unquoted: a `#` after a space or a tab starts a comment.
                let mut end = rest.len();
                let bytes = rest.as_bytes();
                for (at, b) in bytes.iter().enumerate() {
                    if *b == b'#' && at > 0 && matches!(bytes[at - 1], b' ' | b'\t') {
                        end = at;
                        break;
                    }
                }
                Zeroizing::new(rest[..end].trim().to_owned())
            }
        };
        // A built-in name: its value, quoted across lines or not, was read
        // like any other, so the next line is found; it is dropped and
        // listed once (an unclosed quote is a skipped line instead).
        if super::is_builtin_name(name) {
            if !out.reserved.iter().any(|r| r == name) {
                out.reserved.push(name.to_owned());
            }
            continue;
        }
        // An exact copy; the working buffer is wiped as it drops.
        let value = SecretValue::new(value.as_str().to_owned());
        match out.vars.iter_mut().find(|(n, _)| n == name) {
            Some(slot) => slot.1 = value,
            None => out.vars.push((name.to_owned(), value)),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn values(read: &EnvRead) -> Vec<(&str, &str)> {
        read.vars
            .iter()
            .map(|(n, v)| (n.as_str(), v.expose()))
            .collect()
    }

    #[test]
    fn plain_lines_comments_and_export_are_read() {
        let read = parse_env(
            "# Shop of Alexandre\n\nexport STRIPE_KEY = sk_test_fake # live one elsewhere\nDB_HOST=db.example.com\r\nEMPTY=\nURL=https://example.com/#anchor\n",
        );
        assert_eq!(
            values(&read),
            vec![
                ("STRIPE_KEY", "sk_test_fake"),
                ("DB_HOST", "db.example.com"),
                ("EMPTY", ""),
                ("URL", "https://example.com/#anchor"),
            ]
        );
        assert!(read.skipped.is_empty());
    }

    #[test]
    fn quoted_values_keep_their_text_and_may_span_lines() {
        let read = parse_env(
            "A=\"line one\\nline \\\"two\\\"\" # note\nB='literal \\n $HOME'\nKEY=\"-----BEGIN\nfake\n-----END\"\n",
        );
        assert_eq!(
            values(&read),
            vec![
                ("A", "line one\nline \"two\""),
                ("B", "literal \\n $HOME"),
                ("KEY", "-----BEGIN\nfake\n-----END"),
            ]
        );
    }

    #[test]
    fn bad_lines_are_skipped_by_number_and_the_last_value_wins() {
        let read =
            parse_env("A=1\nnot a variable\n9BAD=2\nA=3\nC=\"never closed\nD=4\nE='x' junk\nF=5\n");
        assert_eq!(values(&read), vec![("A", "3"), ("D", "4"), ("F", "5")]);
        assert_eq!(read.skipped, vec![2, 3, 5, 7]);
    }

    #[test]
    fn built_in_names_are_left_out_and_named() {
        let read = parse_env("PORT=3000\nPassword=\"x\ny\"\nAPI_URL=fake\nport=1\n");
        assert_eq!(values(&read), vec![("API_URL", "fake")]);
        assert_eq!(read.reserved, vec!["PORT", "Password", "port"]);
        assert!(read.skipped.is_empty());
    }

    #[test]
    fn a_built_in_name_with_an_unclosed_quote_is_listed_once() {
        // Skipped (its line), not also named as reserved; the next line
        // is still read.
        let read = parse_env("PASSWORD=\"never closed\nUSER=Alexandre\n");
        assert_eq!(values(&read), vec![("USER", "Alexandre")]);
        assert_eq!(read.skipped, vec![1]);
        assert!(read.reserved.is_empty());
    }
}
