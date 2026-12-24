//! Claude Code's `Read(...)` deny rules, so a document read by Acta is not
//! a way around them (ADR 0020, 2). The documented patterns
//! (code.claude.com/docs/en/permissions, "Read and Edit") are matched
//! against every directory they may be relative to, and what cannot be
//! interpreted refuses the file: it fails closed. A rule that only takes
//! something back (`!`) is not honoured.

use std::path::{Path, PathBuf};

use ignore::gitignore::{Gitignore, GitignoreBuilder};
use serde_json::Value;
use unicode_normalization::UnicodeNormalization;

use crate::paths::Os;

/// One settings file and the directory its `/path` rules start from.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Source {
    pub file: PathBuf,
    pub base: PathBuf,
}

/// Why a file may not be read.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Refusal {
    /// A rule matches it.
    Denied,
    /// A settings file cannot be read or is not the documented shape.
    Settings,
    /// A rule Acta cannot interpret.
    Pattern,
}

impl Refusal {
    pub fn text(self) -> &'static str {
        match self {
            Refusal::Denied => "a Read deny rule of Claude Code's settings matches it",
            Refusal::Settings => {
                "Claude Code's settings cannot be read, so its deny rules are not known"
            }
            Refusal::Pattern => {
                "a Read deny rule of Claude Code's settings cannot be interpreted here"
            }
        }
    }
}

/// The settings a session in `dir` sees: the user's, the project's and the
/// local ones of the start directory and of each root, and the managed
/// ones.
pub fn sources(config_dir: Option<&Path>, managed: Option<&Path>, dirs: &[PathBuf]) -> Vec<Source> {
    let mut out = Vec::new();
    if let Some(d) = config_dir {
        out.push(Source {
            file: d.join("settings.json"),
            base: d.to_path_buf(),
        });
    }
    for dir in dirs {
        for name in ["settings.json", "settings.local.json"] {
            out.push(Source {
                file: dir.join(".claude").join(name),
                base: dir.clone(),
            });
        }
    }
    if let Some(m) = managed {
        let base = dirs.first().cloned().unwrap_or_default();
        out.push(Source {
            file: m.join("managed-settings.json"),
            base: base.clone(),
        });
        let mut parts: Vec<PathBuf> = std::fs::read_dir(m.join("managed-settings.d"))
            .into_iter()
            .flatten()
            .flatten()
            .map(|e| e.path())
            .filter(|p| p.extension().is_some_and(|e| e == "json"))
            .collect();
        parts.sort();
        out.extend(parts.into_iter().map(|file| Source {
            file,
            base: base.clone(),
        }));
    }
    let mut seen = Vec::new();
    out.retain(|s| {
        let new = !seen.contains(&s.file);
        seen.push(s.file.clone());
        new
    });
    out
}

/// The directory of managed settings on this system.
pub fn managed_dir(os: Os) -> PathBuf {
    PathBuf::from(match os {
        Os::Windows => r"C:\Program Files\ClaudeCode",
        Os::MacOs => "/Library/Application Support/ClaudeCode",
        Os::Linux => "/etc/claude-code",
    })
}

/// The deny rules read from the settings, ready to test files.
pub struct Rules {
    /// The specifier of each `Read(...)` rule, with its settings' base.
    patterns: Vec<(String, PathBuf)>,
    all: bool,
    broken: bool,
    home: Option<PathBuf>,
    /// The directories relative rules may start from.
    dirs: Vec<PathBuf>,
}

impl Rules {
    pub fn load(sources: &[Source], home: Option<PathBuf>, dirs: Vec<PathBuf>) -> Rules {
        let mut rules = Rules {
            patterns: Vec::new(),
            all: false,
            broken: false,
            home,
            dirs,
        };
        for s in sources {
            let text = match std::fs::read_to_string(&s.file) {
                Ok(t) => t,
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => continue,
                // A path component that is a file: no settings there.
                Err(e) if e.kind() == std::io::ErrorKind::NotADirectory => continue,
                Err(_) => {
                    rules.broken = true;
                    continue;
                }
            };
            let text = text.trim_start_matches('\u{feff}');
            if text.trim().is_empty() {
                continue;
            }
            match serde_json::from_str::<Value>(text) {
                Ok(v) if v.is_object() => rules.add(&v, &s.base),
                _ => rules.broken = true,
            }
        }
        rules
    }

    fn add(&mut self, settings: &Value, base: &Path) {
        let Some(permissions) = settings.get("permissions").filter(|v| !v.is_null()) else {
            return;
        };
        let Some(permissions) = permissions.as_object() else {
            self.broken = true;
            return;
        };
        let Some(deny) = permissions.get("deny").filter(|v| !v.is_null()) else {
            return;
        };
        let Some(deny) = deny.as_array() else {
            self.broken = true;
            return;
        };
        for rule in deny {
            let Some(rule) = rule.as_str().map(str::trim) else {
                self.broken = true;
                continue;
            };
            match rule.split_once('(') {
                None => self.all |= names_read(rule),
                Some((tool, rest)) if names_read(tool.trim()) => match rest.strip_suffix(')') {
                    Some(p) => self
                        .patterns
                        .push((p.trim().to_owned(), base.to_path_buf())),
                    None => self.broken = true,
                },
                Some(_) => {}
            }
        }
    }

    /// Whether every one of `paths` (a file's canonical path and the path
    /// as asked) may be read.
    pub fn check(&self, paths: &[&Path]) -> Result<(), Refusal> {
        if self.broken {
            return Err(Refusal::Settings);
        }
        if self.all {
            return Err(Refusal::Denied);
        }
        let paths: Vec<String> = paths.iter().map(|p| posix(p)).collect();
        let mut unknown = false;
        for (pattern, base) in &self.patterns {
            match self.matches(pattern, base, &paths) {
                Some(true) => return Err(Refusal::Denied),
                Some(false) => {}
                None => unknown = true,
            }
        }
        if unknown {
            return Err(Refusal::Pattern);
        }
        Ok(())
    }

    /// `None` when the pattern cannot be interpreted.
    fn matches(&self, pattern: &str, base: &Path, paths: &[String]) -> Option<bool> {
        let pattern = if cfg!(windows) {
            pattern.replace('\\', "/")
        } else {
            pattern.to_owned()
        };
        let pattern = pattern.as_str();
        if pattern.starts_with('!') {
            return Some(false);
        }
        if pattern.is_empty()
            || pattern.contains(['{', '}', '$', '%', '\0', '\n'])
            || pattern.split('/').any(|s| s == "..")
        {
            return None;
        }
        if matches!(pattern, "*" | "**" | "/**" | "//**" | "./**" | "**/*") {
            return Some(true);
        }
        // `Read(file_path:...)`, a rule on the parameter, has no documented
        // meaning as a pattern.
        if pattern.contains(':') && drive_path(pattern).is_none() {
            return None;
        }
        let mut anchored: Vec<String> = Vec::new();
        if let Some(rest) = pattern.strip_prefix("//") {
            anchored.push(format!("/{rest}"));
        } else if let Some(rest) = pattern.strip_prefix("~/") {
            anchored.push(format!(
                "{}/{rest}",
                glob_escape(&posix(self.home.as_deref()?))
            ));
        } else if pattern == "~" || pattern.starts_with('~') {
            return None;
        } else if let Some(drive) = drive_path(pattern) {
            anchored.push(drive);
        } else {
            // From the settings file for `/path`, from the current
            // directory otherwise. Which one a session has is not known
            // for sure, so each candidate counts.
            let rest = pattern.trim_start_matches("./").trim_start_matches('/');
            if rest.is_empty() {
                return None;
            }
            let mut bases = vec![base];
            bases.extend(self.dirs.iter().map(PathBuf::as_path));
            for b in bases {
                let b = glob_escape(&posix(b));
                let b = b.trim_end_matches('/');
                anchored.push(format!("{b}/{rest}"));
                let explicit = pattern.starts_with('/');
                let inner = rest.trim_end_matches('/');
                // A bare name, and `dir/**`, match at any depth.
                let single = !inner.contains('/')
                    || inner.strip_suffix("/**").is_some_and(|d| !d.contains('/'));
                if single && !explicit {
                    anchored.push(format!("{b}/**/{rest}"));
                }
            }
        }
        // A rule through a linked directory applies where it leads too.
        let led: Vec<String> = anchored.iter().filter_map(|a| through_link(a)).collect();
        anchored.extend(led);
        // As written, then with letter case and Unicode form out of the
        // way: the file systems of two of the three systems tell neither
        // apart, and refusing more is the safe side. Both, as folding a
        // class such as `[A-z]` would drop what lies between the cases.
        let mut may = false;
        for a in anchored {
            let folded = fold(&a);
            for (a, folds) in [(&a, false), (&folded, true)] {
                let exact = compiled(a)?;
                // A class or `?` stands for one byte here: beyond ASCII,
                // what may match is told by one to four of them.
                let wide = widen(a).map(|w| compiled(&w));
                for p in paths {
                    let p = p.trim_start_matches('/');
                    let p = if folds { fold(p) } else { p.to_owned() };
                    let hit = |g: &Gitignore| g.matched_path_or_any_parents(&p, false).is_ignore();
                    if hit(&exact) {
                        return Some(true);
                    }
                    may |= !(a.is_ascii() && p.is_ascii())
                        && match &wide {
                            Some(Some(g)) => hit(g),
                            Some(None) => true,
                            None => false,
                        };
                }
            }
        }
        if may {
            return None;
        }
        Some(false)
    }
}

/// One pattern ready to match, in any ASCII case.
fn compiled(pattern: &str) -> Option<Gitignore> {
    let mut b = GitignoreBuilder::new("");
    b.case_insensitive(true).ok()?;
    b.add_line(None, pattern).ok()?;
    let g = b.build().ok()?;
    (g.num_ignores() == 1).then_some(g)
}

/// Text with letter case and Unicode form out of the way. Through upper
/// case first: it brings together letters with two lower case forms (`σ`
/// and `ς`).
fn fold(text: &str) -> String {
    text.nfc()
        .flat_map(char::to_uppercase)
        .flat_map(char::to_lowercase)
        .nfc()
        .collect()
}

/// The pattern with each `?` and class standing for one to four bytes, so
/// for any one character; `None` when it has neither. A class read wrong
/// here (`[[:alpha:]]`) gives a glob that does not compile, which refuses.
fn widen(pattern: &str) -> Option<String> {
    const ANY: &str = "{?,??,???,????}";
    let mut out = String::with_capacity(pattern.len());
    let mut wider = false;
    let mut chars = pattern.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '\\' => {
                out.push(c);
                out.extend(chars.next());
            }
            '?' => {
                out.push_str(ANY);
                wider = true;
            }
            '[' => {
                wider = true;
                chars.next_if(|c| matches!(c, '!' | '^'));
                let mut inside = String::new();
                inside.extend(chars.next());
                inside.extend(chars.by_ref().take_while(|c| *c != ']'));
                // A named class: left open, it does not compile.
                out.push_str(if inside.contains("[:") { "{" } else { ANY });
            }
            c => out.push(c),
        }
    }
    wider.then_some(out)
}

/// `Read`, or a glob in the tool position that covers it.
fn names_read(tool: &str) -> bool {
    if !tool.contains('*') {
        return tool == "Read";
    }
    let mut parts = tool.split('*');
    let first = parts.next().unwrap_or("");
    let Some(mut rest) = "Read".strip_prefix(first) else {
        return false;
    };
    let parts: Vec<&str> = parts.collect();
    let (last, middle) = parts.split_last().expect("a star splits in two");
    for m in middle {
        match rest.find(m) {
            Some(i) => rest = &rest[i + m.len()..],
            None => return false,
        }
    }
    rest.ends_with(last)
}

/// A path as the rules write it: `/`, and `/c/...` for a Windows drive.
fn posix(path: &Path) -> String {
    let text = path.to_string_lossy();
    if !cfg!(windows) {
        return text.into_owned();
    }
    let text = text.replace('\\', "/");
    let text = text.strip_prefix("//?/").unwrap_or(&text);
    drive_path(text).unwrap_or_else(|| text.to_owned())
}

/// `C:/x` as `/c/x`.
fn drive_path(text: &str) -> Option<String> {
    let b = text.as_bytes();
    (b.len() >= 3 && b[0].is_ascii_alphabetic() && b[1] == b':' && matches!(b[2], b'/' | b'\\'))
        .then(|| {
            format!(
                "/{}{}",
                (b[0] as char).to_ascii_lowercase(),
                text[2..].replace('\\', "/")
            )
        })
}

fn glob_escape(path: &str) -> String {
    let mut out = String::with_capacity(path.len());
    for c in path.chars() {
        if "*?[]\\!#".contains(c) {
            out.push('\\');
        }
        out.push(c);
    }
    out
}

/// The pattern with its literal leading directory resolved, when that
/// leads elsewhere.
fn through_link(pattern: &str) -> Option<String> {
    let parts: Vec<&str> = pattern.split('/').collect();
    let literal = parts
        .iter()
        .take_while(|p| !p.contains(['*', '?', '[', '\\']))
        .count();
    // The longest literal directory that exists.
    for n in (2..=literal).rev() {
        let dir = parts[..n].join("/");
        let native = if cfg!(windows) {
            let d = dir.trim_start_matches('/');
            let (drive, rest) = d.split_at_checked(1)?;
            PathBuf::from(format!("{drive}:{rest}/"))
        } else {
            PathBuf::from(&dir)
        };
        if let Ok(real) = std::fs::canonicalize(&native) {
            let real = posix(&real);
            if real == dir {
                return None;
            }
            let rest = parts[n..].join("/");
            let real = glob_escape(real.trim_end_matches('/'));
            return Some(if rest.is_empty() {
                real
            } else {
                format!("{real}/{rest}")
            });
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    struct T {
        dir: tempfile::TempDir,
        root: PathBuf,
        home: PathBuf,
    }

    fn t() -> T {
        let dir = tempfile::tempdir().unwrap();
        let base = std::fs::canonicalize(dir.path()).unwrap();
        let (root, home) = (base.join("repo"), base.join("home"));
        std::fs::create_dir_all(root.join(".claude")).unwrap();
        std::fs::create_dir_all(home.join(".claude")).unwrap();
        T { dir, root, home }
    }

    impl T {
        fn verdict(&self, file: &str, rules: &[&str], in_user: bool) -> Result<(), Refusal> {
            let json = serde_json::json!({ "permissions": { "deny": rules } }).to_string();
            let (user, project) = (
                self.home.join(".claude/settings.json"),
                self.root.join(".claude/settings.json"),
            );
            let _ = std::fs::remove_file(&user);
            let _ = std::fs::remove_file(&project);
            std::fs::write(if in_user { &user } else { &project }, json).unwrap();
            self.load().check(&[&self.root.join(file)])
        }

        fn load(&self) -> Rules {
            let dirs = vec![self.root.clone()];
            let s = sources(Some(&self.home.join(".claude")), None, &dirs);
            Rules::load(&s, Some(self.home.clone()), dirs)
        }
    }

    #[test]
    fn documented_patterns_deny() {
        let t = t();
        let root = posix(&t.root);
        let abs = format!("Read(/{root}/docs/**)");
        for (rule, file) in [
            ("Read", "docs/a.md"),
            ("Read(*)", "docs/a.md"),
            ("Read(**)", "docs/a.md"),
            ("*", "docs/a.md"),
            ("Re*", "docs/a.md"),
            ("Read(a.md)", "docs/deep/a.md"),
            ("Read(*.md)", "docs/deep/a.md"),
            ("Read(./docs/a.md)", "docs/a.md"),
            ("Read(docs/a.md)", "docs/a.md"),
            ("Read(/docs/a.md)", "docs/a.md"),
            ("Read(/docs)", "docs/deep/a.md"),
            ("Read(docs/)", "docs/deep/a.md"),
            ("Read(docs/**)", "docs/deep/a.md"),
            // One directory before /** matches at any depth.
            ("Read(private/**)", "docs/private/a.md"),
            ("Read(**/private/**)", "docs/private/a.md"),
            ("Read(/docs/*/a.md)", "docs/x/a.md"),
            ("Read(DOCS/a.md)", "docs/a.md"),
            (abs.as_str(), "docs/a.md"),
        ] {
            assert_eq!(
                t.verdict(file, &[rule], false),
                Err(Refusal::Denied),
                "{rule}"
            );
        }
        // From the user's settings, relative rules start at the project.
        assert_eq!(
            t.verdict("docs/a.md", &["Read(docs/**)"], true),
            Err(Refusal::Denied)
        );
    }

    #[test]
    fn letters_beyond_ascii_deny_in_any_case_and_form() {
        let t = t();
        let nfd = "e\u{301}te\u{301}";
        for (rule, file) in [
            ("Read(Été/**)", "été/a.md".to_owned()),
            ("Read(été/**)", "ÉTÉ/a.md".to_owned()),
            ("Read(Été/**)", format!("{nfd}/a.md")),
            ("Read(E\u{301}TE\u{301}/**)", "été/a.md".to_owned()),
            ("Read(ΟΔΟΣ/**)", "οδος/a.md".to_owned()),
            ("Read(ΟΔΟΣ.md)", "οδοσ.md".to_owned()),
            ("Read(docs/STRASSE.md)", "docs/straße.md".to_owned()),
            // A range over both cases still covers what is between them.
            ("Read([A-z]x.md)", "_x.md".to_owned()),
        ] {
            assert_eq!(
                t.verdict(&file, &[rule], false),
                Err(Refusal::Denied),
                "{rule}"
            );
        }
        // One character of a pattern against letters of several bytes: when
        // it may match, the file is refused; when it cannot, it is not.
        for (rule, file) in [
            ("Read(?t?/**)", "été/a.md"),
            ("Read([éè]t*/**)", "été/a.md"),
            ("Read([!a]té/**)", "été/a.md"),
            ("Read([[:alpha:]]té/**)", "été/a.md"),
        ] {
            assert_eq!(
                t.verdict(file, &[rule], false),
                Err(Refusal::Pattern),
                "{rule}"
            );
        }
        for (rule, file) in [
            ("Read(Été/**)", "docs/a.md"),
            ("Read(hiver/**)", "été/a.md"),
            ("Read(*.p?m)", "été/a.md"),
            ("Read(*.[pP]em)", "été/a.md"),
        ] {
            assert_eq!(t.verdict(file, &[rule], false), Ok(()), "{rule}");
        }
    }

    #[test]
    fn home_rules_and_other_tools() {
        let t = t();
        let inside = t.home.join("notes/a.md");
        std::fs::write(
            t.home.join(".claude/settings.json"),
            r#"{"permissions":{"deny":["Read(~/notes/**)","Bash(curl *)","Edit(docs/**)"]}}"#,
        )
        .unwrap();
        assert_eq!(t.load().check(&[&inside]), Err(Refusal::Denied));
        assert_eq!(t.load().check(&[&t.root.join("docs/a.md")]), Ok(()));
    }

    #[test]
    fn what_does_not_match_is_allowed() {
        let t = t();
        for rule in [
            "Read(./.env)",
            "Read(secrets/**)",
            "Read(src/docs/a.md)",
            "Read(!docs/**)",
            "Read(~/x/**)",
            "WebFetch",
            "mcp__*",
        ] {
            assert_eq!(t.verdict("docs/a.md", &[rule], false), Ok(()), "{rule}");
        }
    }

    #[test]
    fn what_cannot_be_interpreted_refuses() {
        let t = t();
        for rule in [
            "Read()",
            "Read(../x/**)",
            "Read({a,b}/**)",
            "Read($HOME/x)",
            "Read(~alexandre/x)",
            "Read([z-a])",
            "Read(file_path:*docs*)",
        ] {
            assert_eq!(
                t.verdict("docs/a.md", &[rule], false),
                Err(Refusal::Pattern),
                "{rule}"
            );
        }
        assert_eq!(
            t.verdict("docs/a.md", &["Read(docs/**"], false),
            Err(Refusal::Settings)
        );
        for text in [
            "{ not json",
            "[]",
            r#"{"permissions":[]}"#,
            r#"{"permissions":{"deny":"Read"}}"#,
            r#"{"permissions":{"deny":[1]}}"#,
        ] {
            std::fs::write(t.root.join(".claude/settings.local.json"), text).unwrap();
            assert_eq!(
                t.load().check(&[&t.root.join("docs/a.md")]),
                Err(Refusal::Settings),
                "{text}"
            );
        }
    }

    #[test]
    fn managed_settings_count_too() {
        let t = t();
        let managed = t.dir.path().join("managed");
        std::fs::create_dir_all(managed.join("managed-settings.d")).unwrap();
        std::fs::write(
            managed.join("managed-settings.d/20-x.json"),
            r#"{"permissions":{"deny":["Read(docs/**)"]}}"#,
        )
        .unwrap();
        let dirs = vec![t.root.clone()];
        let s = sources(None, Some(&managed), &dirs);
        let r = Rules::load(&s, None, dirs);
        assert_eq!(r.check(&[&t.root.join("docs/a.md")]), Err(Refusal::Denied));
    }

    #[cfg(unix)]
    #[test]
    fn a_rule_through_a_link_applies_where_it_leads() {
        let t = t();
        std::fs::create_dir_all(t.root.join("docs")).unwrap();
        let link = t.dir.path().join("link");
        std::os::unix::fs::symlink(&t.root, &link).unwrap();
        let link = std::fs::canonicalize(t.dir.path()).unwrap().join("link");
        let rule = format!("Read(/{}/docs/**)", link.display());
        assert_eq!(
            t.verdict("docs/a.md", &[&rule], false),
            Err(Refusal::Denied)
        );
    }
}
