//! Lines of a file that look like secrets (ADR 0020, 2). Reported by line
//! number only, never with the value. It errs towards flagging: the user
//! says when a line is not one.

/// The numbers (from 1) of the lines that look like secrets.
pub fn suspicious_lines(text: &str) -> Vec<usize> {
    text.lines()
        .enumerate()
        .filter(|(_, l)| looks_secret(l))
        .map(|(i, _)| i + 1)
        .collect()
}

/// Tokens whose shape alone names what they are.
const PREFIXES: [&str; 9] = [
    "ghp_",
    "gho_",
    "ghs_",
    "github_pat_",
    "glpat-",
    "sk-",
    "xoxb-",
    "xoxp-",
    "AKIA",
];

fn looks_secret(line: &str) -> bool {
    let lower = line.to_ascii_lowercase();
    if lower.contains("-----begin") && lower.contains("private key") {
        return true;
    }
    if [
        "password",
        "passwd",
        "pwd",
        "token",
        "secret",
        "api_key",
        "apikey",
        "access_key",
    ]
    .iter()
    .any(|w| assigns(&lower, line, w))
    {
        return true;
    }
    if url_with_password(line) {
        return true;
    }
    let words = || {
        line.split(|c: char| !(c.is_ascii_alphanumeric() || "+/=_-".contains(c)))
            .filter(|w| !w.is_empty())
    };
    words().any(|w| {
        PREFIXES
            .iter()
            .any(|p| w.starts_with(p) && w.len() >= p.len() + 12)
    }) || (lower.contains("key") && words().any(random_looking))
}

/// `password=x`, `DB_PASSWORD = "x"`, and `token: x` when the value looks
/// like one rather than a sentence.
fn assigns(lower: &str, line: &str, word: &str) -> bool {
    let mut from = 0;
    while let Some(at) = lower[from..].find(word) {
        let end = from + at + word.len();
        from = end;
        // The rest of the name, a closing quote, spaces.
        let rest = lower[end..]
            .trim_start_matches(|c: char| c.is_ascii_alphanumeric() || "_-".contains(c))
            .trim_start_matches(['"', '\'', '`'])
            .trim_start();
        let value = |r: &str| -> String {
            let raw = &line[line.len() - r.len()..];
            raw.trim_start_matches([' ', '"', '\'', '`'])
                .split(|c: char| c.is_whitespace() || "\"'`,;".contains(c))
                .next()
                .unwrap_or("")
                .to_owned()
        };
        if let Some(r) = rest.strip_prefix('=') {
            if !r.starts_with('=') && !value(r).is_empty() {
                return true;
            }
        } else if let Some(r) = rest.strip_prefix(':') {
            let v = value(r);
            if v.len() >= 8 && v.bytes().any(|b| b.is_ascii_digit()) {
                return true;
            }
        }
    }
    false
}

/// `scheme://user:password@host`.
fn url_with_password(line: &str) -> bool {
    line.match_indices("://").any(|(i, _)| {
        let authority = line[i + 3..]
            .split(|c: char| c.is_whitespace() || "/?#\"'`<>".contains(c))
            .next()
            .unwrap_or("");
        authority
            .rsplit_once('@')
            .and_then(|(user, _)| user.split_once(':'))
            .is_some_and(|(_, password)| !password.is_empty())
    })
}

/// A long run of letters and digits with little repetition.
fn random_looking(word: &str) -> bool {
    let n = word.len();
    let has = |f: fn(&u8) -> bool| word.as_bytes().iter().any(f);
    if n < 20 || !has(u8::is_ascii_digit) || !has(u8::is_ascii_alphabetic) {
        return false;
    }
    // A path or a slug in lower case is words, not a key.
    if word.contains(['/', '-', '_']) && !has(u8::is_ascii_uppercase) {
        return false;
    }
    let mut seen = [0usize; 256];
    for b in word.bytes() {
        seen[b as usize] += 1;
    }
    let entropy: f64 = seen
        .iter()
        .filter(|c| **c > 0)
        .map(|c| {
            let p = *c as f64 / n as f64;
            -p * p.log2()
        })
        .sum();
    entropy >= 3.0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_looks_like_a_secret_is_flagged_by_line() {
        let text = "# Setup\n\
            password=hunter2\n\
            DB_PASSWORD = \"x\"\n\
            export TOKEN='abc'\n\
            client_secret=1\n\
            -----BEGIN OPENSSH PRIVATE KEY-----\n\
            postgres://app:s3cr3t@db.local/acta\n\
            the key is 9f86d081884c7d659a2feaa0c55ad015\n\
            token: a8Bf02kdL1\n\
            use ghp_abcdefghijklmnop1234\n";
        assert_eq!(suspicious_lines(text), [2, 3, 4, 5, 6, 7, 8, 9, 10]);
    }

    #[test]
    fn plain_prose_is_not() {
        for line in [
            "The password is kept in the system keychain.",
            "Passwords: at least twelve characters.",
            "if token == expected { }",
            "See https://example.org/docs/key and docs/decisions/0003-storage-and-key-handling.md",
            "The key lives in Credential Manager; see 2026-10-02.",
            "The commit 9f86d081884c7d659a2feaa0c55ad015a3bf4f1b fixed it.",
            "contact alexandre@example.org",
            "password=",
        ] {
            assert_eq!(suspicious_lines(line), Vec::<usize>::new(), "{line}");
        }
    }
}
