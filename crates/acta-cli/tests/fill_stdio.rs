//! End to end: the first fill (ADR 0020) through the real `acta` binary.
//! The MCP tool `fill` over stdio as Claude Code drives it, and
//! `acta fill --file` as the user runs it. The data directory, the home
//! folder and Claude Code's settings are temporary; the key is in a key
//! file there. The real ones are never touched.

use serde_json::{Value, json};
use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
use std::time::{Duration, Instant};

const EXE: &str = env!("CARGO_BIN_EXE_acta-cli");

/// A data directory and a home folder with one repository in it.
struct Place {
    tmp: tempfile::TempDir,
}

impl Place {
    fn new() -> Place {
        let tmp = tempfile::tempdir().unwrap();
        let p = Place { tmp };
        std::fs::create_dir_all(p.home().join(".claude")).unwrap();
        std::fs::create_dir_all(p.repo().join(".git/refs")).unwrap();
        std::fs::write(p.repo().join(".git/HEAD"), "ref: refs/heads/main\n").unwrap();
        p
    }

    fn home(&self) -> PathBuf {
        self.tmp.path().join("home")
    }

    fn repo(&self) -> PathBuf {
        self.home().join("harbour")
    }

    fn cmd(&self) -> Command {
        let mut c = Command::new(EXE);
        for name in [
            "ACTA_DEV_KEYSTORE",
            "ACTA_PROJECT",
            "ACTA_EPIC",
            "ACTA_TOPIC",
            "ACTA_LAUNCH",
            "CLAUDE_CODE_SESSION_ID",
            "CLAUDECODE",
            "CLAUDE_CODE_ENTRYPOINT",
            "CLAUDE_PROJECT_DIR",
        ] {
            c.env_remove(name);
        }
        c.env("ACTA_DEV_DATA_DIR", self.tmp.path().join("data"))
            .env("HOME", self.home())
            .env("USERPROFILE", self.home())
            .env("CLAUDE_CONFIG_DIR", self.home().join(".claude"))
            .env("ACTA_DEV_PREREQS_PATH", self.tmp.path().join("no-tools"))
            .current_dir(self.repo());
        c
    }

    /// Runs a command in the repository; (ok, stdout, stderr).
    fn cli_env(&self, args: &[&str], stdin: &str, env: &[(&str, &str)]) -> (bool, String, String) {
        let mut child = self
            .cmd()
            .args(args)
            .envs(env.iter().copied())
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap();
        // The command may end without reading its input.
        let _ = child.stdin.take().unwrap().write_all(stdin.as_bytes());
        let out = child.wait_with_output().unwrap();
        (
            out.status.success(),
            String::from_utf8_lossy(&out.stdout).into_owned(),
            String::from_utf8_lossy(&out.stderr).into_owned(),
        )
    }

    fn cli(&self, args: &[&str], stdin: &str) -> String {
        let (ok, out, err) = self.cli_env(args, stdin, &[]);
        assert!(ok, "{args:?}: {out}{err}");
        out
    }

    fn mcp(&self) -> Mcp {
        let mut child = self
            .cmd()
            .arg("mcp")
            .env("CLAUDE_PROJECT_DIR", self.repo())
            .env("CLAUDE_CODE_SESSION_ID", "fill-session")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .unwrap();
        let mut m = Mcp {
            stdin: child.stdin.take().unwrap(),
            stdout: BufReader::new(child.stdout.take().unwrap()),
            child,
            next: 1,
        };
        m.request(
            "initialize",
            json!({"protocolVersion": "2025-06-18", "capabilities": {},
                   "clientInfo": {"name": "e2e", "version": "0"}}),
        );
        m.send(json!({"jsonrpc": "2.0", "method": "notifications/initialized"}));
        m
    }
}

struct Mcp {
    child: Child,
    stdin: ChildStdin,
    stdout: BufReader<ChildStdout>,
    next: i64,
}

impl Mcp {
    fn send(&mut self, v: Value) {
        writeln!(self.stdin, "{v}").unwrap();
        self.stdin.flush().unwrap();
    }

    fn request(&mut self, method: &str, params: Value) -> Value {
        let id = self.next;
        self.next += 1;
        self.send(json!({"jsonrpc": "2.0", "id": id, "method": method, "params": params}));
        loop {
            let mut line = String::new();
            assert!(
                self.stdout.read_line(&mut line).unwrap() > 0,
                "server closed"
            );
            let v: Value = serde_json::from_str(&line).unwrap();
            if v["id"] == json!(id) {
                return v;
            }
        }
    }

    /// (is_error, text)
    fn call(&mut self, name: &str, args: Value) -> (bool, String) {
        let r = self.request("tools/call", json!({"name": name, "arguments": args}));
        let result = &r["result"];
        assert!(result.get("structuredContent").is_none(), "{r}");
        let text = result["content"][0]["text"].as_str().expect("text");
        (result["isError"] == json!(true), text.to_owned())
    }

    fn ok(&mut self, name: &str, args: Value) -> String {
        let (err, text) = self.call(name, args.clone());
        assert!(!err, "{name} {args}: {text}");
        text
    }

    /// A dry run within its budget: the text and the code.
    fn dry(&mut self, outline: &str, batch: Option<&str>) -> (String, String) {
        let mut args = json!({"outline": outline});
        if let Some(b) = batch {
            args["batch"] = json!(b);
        }
        let text = self.ok("fill", args);
        assert!(text.chars().count() <= 1_200, "{text}");
        let code = code_in(&text);
        (text, code)
    }

    /// Writes a dry run; the ack is within its budget.
    fn confirm(&mut self, code: &str) -> String {
        let text = self.ok("fill", json!({"confirm": code}));
        assert!(text.starts_with("ok I-"), "{text}");
        assert!(text.chars().count() <= 320, "{text}");
        text
    }
}

impl Drop for Mcp {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

fn code_in(text: &str) -> String {
    text.lines()
        .find_map(|l| l.strip_prefix("code "))
        .unwrap_or_else(|| panic!("no code: {text}"))
        .to_owned()
}

const FIRST: &str = r#"project "Harbour" · link
  > A local-first tracker for the harbour, kept by Alexandre.
contact "Marie Dubois" · Head of legal, Acme [csv:12]
epic "Storage" · due 2027-01-15 [notes:storage]
  topic "Encrypted database" · active · report Marie Dubois [todo:TODO.md:4]
    state: SQLCipher works on Windows. Next: WAL test.
    question "May backups leave the EU?" · asked Marie Dubois
    entry decision 2026-10-02: Raw 32-byte key, no KDF (from notes.md, Alexandre)
  doc "Storage requirements" · file docs/storage.md
    summary: What storage must guarantee; read before changing the storage layer.
memory project "Clippy runs with -D warnings" [file:CONTRIBUTING.md]
  summary: CI fails on any clippy warning; run it before proposing a commit.
  > The CI job runs cargo clippy --workspace --all-targets -- -D warnings.
"#;

#[test]
fn an_unlinked_folder_becomes_a_project_and_the_session_its_own() {
    let p = Place::new();
    std::fs::create_dir_all(p.repo().join("docs")).unwrap();
    std::fs::write(
        p.repo().join("docs/storage.md"),
        "# Storage\n\nWrites survive a power cut.\n",
    )
    .unwrap();
    std::fs::write(p.repo().join("CONTRIBUTING.md"), "Run clippy.\n").unwrap();
    // Another project exists: an unlinked session learns nothing of it.
    let far = p.home().join("far");
    std::fs::create_dir_all(&far).unwrap();
    let far_s = far.to_str().unwrap();
    p.cli(&["link", far_s, "--keep-auto-memory"], "");

    let mut m = p.mcp();
    let (err, text) = m.call("brief", json!({}));
    assert!(err && text.contains("not linked"), "{text}");

    let (dry, code) = m.dry(FIRST, None);
    assert!(dry.contains("1 project (new, links this folder)"), "{dry}");
    assert!(!dry.contains("far"), "{dry}");
    // A dry run writes nothing, and nothing is linked by it.
    let (err, _) = m.call("brief", json!({}));
    assert!(err);
    let settings = p.repo().join(".claude/settings.local.json");
    assert!(!settings.exists());

    let ack = m.confirm(&code);
    assert!(ack.contains("P-2 linked"), "{ack}");
    let written = std::fs::read_to_string(&settings).unwrap();
    assert!(
        written.contains("\"autoMemoryEnabled\": false"),
        "{written}"
    );

    // The same server is now bound to the new project, for every tool.
    let brief = m.ok("brief", json!({}));
    assert!(brief.contains("Harbour"), "{brief}");
    let topics = m.ok("find", json!({"query": "encrypted"}));
    assert!(topics.contains("Encrypted database"), "{topics}");
    let kb = m.ok("kb", json!({}));
    assert!(kb.contains("Clippy runs"), "{kb}");
    let doc = m.ok("kb_read", json!({"id": "K-1"}));
    assert!(doc.contains("Writes survive a power cut."), "{doc}");
    // And presence has started for it, without a new session.
    let deadline = Instant::now() + Duration::from_secs(10);
    while p.cli(&["sessions"], "").contains("no Claude Code session") {
        assert!(Instant::now() < deadline, "presence never started");
        std::thread::sleep(Duration::from_millis(100));
    }

    // Bound now: no second project from here, and the code is spent.
    let text = m.ok(
        "fill",
        json!({"outline": "project \"Second\" · link\nepic \"One\"\n"}),
    );
    assert!(
        text.contains("no code") && !text.contains("\ncode "),
        "{text}"
    );
    let (err, text) = m.call("fill", json!({"confirm": code}));
    assert!(err && text.contains("dry run"), "{text}");
}

fn part(range: std::ops::Range<usize>, under: &str) -> String {
    let mut s = String::from(under);
    for i in range {
        s += &format!(
            "  topic \"Dock number {i}\" · planned [csv:{i}]\n    > Row {i} of the list Alexandre keeps.\n"
        );
    }
    s
}

#[test]
fn a_large_source_is_written_in_parts_of_one_import() {
    let p = Place::new();
    p.cli(&["link", "--keep-auto-memory"], "");
    let mut m = p.mcp();
    let (_, code) = m.dry(&part(0..100, "epic \"Docks\" [csv:docks]\n"), None);
    let ack = m.confirm(&code);
    assert!(
        ack.contains("I-1 part 1") && ack.contains("T-1..T-100"),
        "{ack}"
    );
    drop(m);

    // A later session of the same project goes on.
    let mut m = p.mcp();
    let (dry, code) = m.dry(&part(100..180, "epic = [csv:docks]\n"), Some("I-1"));
    assert!(dry.contains("80 topics"), "{dry}");
    let ack = m.confirm(&code);
    assert!(
        ack.contains("I-1 part 2") && ack.contains("T-101..T-180"),
        "{ack}"
    );
    let last = m.ok("brief", json!({"id": "T-180"}));
    assert!(
        last.contains("Dock number 179") && last.contains("E-1"),
        "{last}"
    );
    // One import, one snapshot: none for its second part.
    let snapshots = p.cli(&["snapshot", "list"], "");
    assert_eq!(snapshots.matches("-import.db").count(), 1, "{snapshots}");
    // More than a call holds is refused whole.
    let (err, text) = m.call(
        "fill",
        json!({"outline": part(200..360, "epic = [csv:docks]\n"), "batch": "I-1"}),
    );
    assert!(err && text.contains("150"), "{text}");
}

#[test]
fn a_second_run_keeps_what_the_user_edited() {
    let p = Place::new();
    p.cli(&["link", "--keep-auto-memory"], "");
    let outline = |status: &str, about: &str| {
        format!(
            "topic \"Dock lights\" · {status} [csv:1]\n  > {about}\n\
             topic \"Dock gates\" · {status} [csv:2]\n  > {about}\n"
        )
    };
    let mut m = p.mcp();
    let (_, code) = m.dry(&outline("planned", "From the list."), None);
    m.confirm(&code);
    // The user moves one of them.
    p.cli(&["update", "T-1", "--status", "blocked"], "");

    let (dry, code) = m.dry(&outline("done", "From the new list."), None);
    assert!(
        dry.contains("re-run of I-1") && dry.contains("1 field kept"),
        "{dry}"
    );
    let ack = m.confirm(&code);
    assert!(ack.contains("2 updated"), "{ack}");
    let lights = m.ok("brief", json!({"id": "T-1"}));
    assert!(lights.contains("blocked"), "{lights}");
    let gates = m.ok("brief", json!({"id": "T-2"}));
    assert!(gates.contains("done"), "{gates}");
    // Nothing was doubled, and a third run has nothing left to write.
    let (err, _) = m.call("brief", json!({"id": "T-3"}));
    assert!(err);
    let text = m.ok(
        "fill",
        json!({"outline": outline("done", "From the new list.")}),
    );
    assert!(!text.contains("\ncode "), "{text}");
}

#[test]
fn a_code_goes_stale_when_the_store_changes() {
    let p = Place::new();
    p.cli(&["link", "--keep-auto-memory"], "");
    let mut m = p.mcp();
    let (_, code) = m.dry("topic \"Dock lights\" [csv:1]\n", None);
    m.confirm(&code);
    let next = "topic \"Dock lights at night\" · active [csv:1]\n";
    let (_, old) = m.dry(next, None);
    p.cli(&["update", "T-1", "--status", "done"], "");
    let (err, text) = m.call("fill", json!({"confirm": old}));
    assert!(err && text.contains("changed"), "{text}");
    assert!(text.chars().count() <= 1_200, "{text}");
    assert!(!m.ok("brief", json!({"id": "T-1"})).contains("at night"));
    // It came with the new dry run and its own code.
    let new = code_in(&text);
    assert_ne!(new, old);
    m.confirm(&new);
    let brief = m.ok("brief", json!({"id": "T-1"}));
    assert!(
        brief.contains("at night") && brief.contains("done"),
        "{brief}"
    );
    // Another server knows none of these codes.
    let (_, code) = m.dry("topic \"Dock gates\" [csv:2]\n", None);
    let (err, text) = p.mcp().call("fill", json!({"confirm": code}));
    assert!(err, "{text}");
}

#[test]
fn lines_marked_checked_hold_for_the_text_of_their_dry_run() {
    let p = Place::new();
    p.cli(&["link", "--keep-auto-memory"], "");
    let file = p.repo().join("setup.md");
    std::fs::write(&file, "Setup\ntoken=example\n").unwrap();
    let outline = "doc \"Setup\" · file setup.md · secrets checked\n  summary: How to set it up.\n";
    let mut m = p.mcp();
    let (dry, code) = m.dry(outline, None);
    assert!(
        dry.contains("line 1: setup.md line 2 looks like a secret, marked checked"),
        "{dry}"
    );
    std::fs::write(&file, "token=real\nSetup\n").unwrap();
    let (err, text) = m.call("fill", json!({"confirm": code}));
    assert!(err && !text.contains("\ncode "), "{text}");
    assert!(
        text.contains("setup.md changed since it was marked checked; now line 1"),
        "{text}"
    );
    assert!(!text.contains("real"), "{text}");
    let (err, _) = m.call("kb_read", json!({"id": "K-1"}));
    assert!(err, "nothing was written");
    let (dry, code) = m.dry(outline, None);
    assert!(dry.contains("changed since it was marked checked"), "{dry}");
    m.confirm(&code);
}

#[test]
fn the_user_fills_from_a_file() {
    let p = Place::new();
    let file = p.tmp.path().join("outline.txt");
    std::fs::write(&file, "project \"Harbour\" · link\ntopic \"Dock lights\"\n").unwrap();
    let args = ["fill", "--file", file.to_str().unwrap()];

    // No terminal to ask on, and no --yes: nothing is written.
    let (ok, _, err) = p.cli_env(&args, "y\n", &[]);
    assert!(!ok && err.contains("--yes"), "{err}");
    // Claude Code has its own way in, --yes or not.
    let yes = [&args[..], &["--yes"]].concat();
    let (ok, out, err) = p.cli_env(&yes, "", &[("CLAUDECODE", "1")]);
    assert!(!ok && err.contains("/acta:init"), "{out}{err}");
    let (ok, _, _) = p.cli_env(&["brief"], "", &[]);
    assert!(!ok, "still not linked");

    let out = p.cli(&yes, "");
    assert!(
        out.contains("dry run") && out.contains("ok I-1 part 1") && out.contains("P-1 linked"),
        "{out}"
    );
    assert!(p.cli(&["brief"], "").contains("Harbour"));

    // A line to settle first: an error, for the script that ran it.
    std::fs::write(&file, "topic \"Dock gates\" · report Nobody\n").unwrap();
    let (ok, out, err) = p.cli_env(&yes, "", &[]);
    assert!(!ok && err.contains("no code: settle line 1"), "{out}{err}");
    // Nothing to write is not one.
    std::fs::write(&file, "topic \"Dock lights\"\n").unwrap();
    assert!(p.cli(&yes, "").contains("nothing to write"));
}

#[test]
fn the_user_undoes_an_import() {
    let p = Place::new();
    assert_eq!(p.cli(&["imports"], "").trim(), "no imports yet");
    let mut m = p.mcp();
    let (_, code) = m.dry(
        "project \"Harbour\" · link\ntopic \"Dock lights\" · planned [csv:1]\n",
        None,
    );
    m.confirm(&code);
    let (_, code) = m.dry(
        "topic \"Dock lights\" · done [csv:1]\ntopic \"Dock gates\" [csv:2]\n",
        None,
    );
    m.confirm(&code);
    let settings = p.repo().join(".claude/settings.local.json");
    assert!(settings.exists());

    let list = p.cli(&["imports"], "");
    let lines: Vec<&str> = list.lines().collect();
    assert_eq!(lines.len(), 2, "{list}");
    assert!(
        lines[0].starts_with("I-2 · ")
            && lines[0].ends_with(" · P-1 Harbour · csv · 1 created, 1 updated"),
        "{list}"
    );

    // Not Claude Code's, neither the list nor the undo, --yes or not.
    for args in [&["imports"][..], &["imports", "undo", "I-2", "--yes"]] {
        let (ok, out, err) = p.cli_env(args, "", &[("CLAUDECODE", "1")]);
        assert!(!ok && err.contains("not Claude Code"), "{out}{err}");
    }
    // No terminal to ask on, and no --yes; an older one; an unknown one.
    for (args, why) in [
        (&["imports", "undo", "I-2"][..], "--yes"),
        (&["imports", "undo", "I-1", "--yes"], "undo I-2 first"),
        (&["imports", "undo", "I-9", "--yes"], "I-9"),
        (&["imports", "undo", "P-1", "--yes"], "such as I-3"),
    ] {
        let (ok, out, err) = p.cli_env(args, "y\n", &[]);
        assert!(!ok && err.contains(why), "{args:?}: {out}{err}");
    }

    let out = p.cli(&["imports", "undo", "I-2", "--yes"], "");
    assert_eq!(
        out,
        "1 record goes to the trash.\n1 value goes back to what it was before the import.\nok I-2 undone\n"
    );
    // The session that wrote it reads the old value, and may fill again.
    let brief = m.ok("brief", json!({"id": "T-1"}));
    assert!(brief.contains("planned"), "{brief}");
    let (err, _) = m.call("brief", json!({"id": "T-2"}));
    assert!(err);

    m.ok("update", json!({"id": "T-1", "status": "blocked"}));
    let out = p.cli(&["imports", "undo", "I-1", "--yes"], "");
    assert!(
        out.contains("\n1 of the import's records was changed since it was written.\n")
            && out.contains("The project P-1 Harbour goes to the trash")
            && out.contains("2 records go to the trash.")
            && out.contains("harbour is no longer linked to this project.")
            && out.contains("Acta's settings for Claude Code are removed from it.")
            && out.ends_with("ok I-1 undone\n"),
        "{out}"
    );
    assert!(!settings.exists());
    let (ok, _, _) = p.cli_env(&["brief"], "", &[]);
    assert!(!ok, "still linked");
    let list = p.cli(&["imports"], "");
    assert_eq!(list.matches(" · undone 20").count(), 2, "{list}");
    let (ok, _, err) = p.cli_env(&["imports", "undo", "I-1", "--yes"], "", &[]);
    assert!(!ok && err.contains("already undone"), "{err}");
}

/// What `/acta:init` teaches is what the parser takes, whole.
#[test]
fn the_example_of_the_skill_is_accepted() {
    let skill = include_str!("../plugin/skills/init/SKILL.md");
    let example = skill.split("```text\n").nth(1).unwrap();
    let example = example.split("```").next().unwrap();
    let p = Place::new();
    std::fs::create_dir_all(p.repo().join("docs")).unwrap();
    std::fs::write(p.repo().join("docs/storage.md"), "Writes survive.\n").unwrap();
    std::fs::write(p.repo().join("CONTRIBUTING.md"), "Run clippy.\n").unwrap();
    let mut m = p.mcp();
    let (dry, code) = m.dry(example, None);
    assert!(!dry.contains("\nline "), "{dry}");
    let ack = m.confirm(&code);
    assert!(ack.contains("P-1 linked"), "{ack}");
}
