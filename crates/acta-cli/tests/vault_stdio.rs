//! End to end: `acta mcp vault` over stdio, as Claude Code drives it
//! (ADR 0018, 7 and 11). The tool list and its budget everywhere; on
//! Windows, `vault_list` through the real named pipe and handshake to a
//! stand-in for the app with a vault broker, keyed from a store in a
//! temporary directory. The real app is never started.

use serde_json::{Value, json};
use std::io::{BufRead, BufReader, Write};
use std::path::Path;
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};

const EXE: &str = env!("CARGO_BIN_EXE_acta-cli");

struct Mcp {
    child: Child,
    stdin: ChildStdin,
    stdout: BufReader<ChildStdout>,
    next: i64,
}

impl Mcp {
    fn start(data: &Path, server: &str) -> (Mcp, String) {
        let mut child = Command::new(EXE)
            .args(["mcp", server])
            .env("ACTA_DEV_DATA_DIR", data)
            .env("ACTA_DEV_APP", data.join("no-such-app.exe"))
            .env_remove("ACTA_DEV_KEYSTORE")
            .env_remove("ACTA_TOPIC")
            .env("ACTA_PROJECT", "P-1")
            .env_remove("ACTA_LAUNCH")
            .env("CLAUDE_CODE_SESSION_ID", "0b5e7c2a-alexandre")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .unwrap();
        let stdin = child.stdin.take().unwrap();
        let stdout = BufReader::new(child.stdout.take().unwrap());
        let mut m = Mcp {
            child,
            stdin,
            stdout,
            next: 1,
        };
        let init = m.request(
            "initialize",
            json!({"protocolVersion": "2025-11-25", "capabilities": {},
                   "clientInfo": {"name": "e2e", "version": "0"}}),
        );
        let instructions = init["result"]["instructions"].as_str().unwrap().to_string();
        let line = json!({"jsonrpc": "2.0", "method": "notifications/initialized"});
        writeln!(m.stdin, "{line}").unwrap();
        m.stdin.flush().unwrap();
        (m, instructions)
    }

    fn request(&mut self, method: &str, params: Value) -> Value {
        let id = self.next;
        self.next += 1;
        let line = json!({"jsonrpc": "2.0", "id": id, "method": method, "params": params});
        writeln!(self.stdin, "{line}").unwrap();
        self.stdin.flush().unwrap();
        loop {
            let mut buf = String::new();
            assert!(
                self.stdout.read_line(&mut buf).unwrap() > 0,
                "server closed"
            );
            let v: Value = serde_json::from_str(&buf).unwrap();
            if v["id"] == json!(id) {
                return v;
            }
        }
    }

    /// `(is_error, text)`.
    fn call(&mut self, tool: &str, args: Value) -> (bool, String) {
        let r = self.request("tools/call", json!({"name": tool, "arguments": args}));
        let result = &r["result"];
        assert!(result.get("structuredContent").is_none());
        let content = result["content"].as_array().unwrap();
        assert!(content.iter().all(|c| c["type"] == "text"));
        let text = content
            .iter()
            .map(|c| c["text"].as_str().unwrap().to_string())
            .collect::<Vec<_>>()
            .join("\n");
        (result["isError"] == json!(true), text)
    }
}

impl Drop for Mcp {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

#[test]
fn one_tool_always_loaded_and_a_small_listing() {
    let tmp = tempfile::tempdir().unwrap();
    let (mut m, instructions) = Mcp::start(tmp.path(), "vault");
    assert!(instructions.len() < 400, "{}", instructions.len());
    assert!(instructions.contains("never see a value"));
    let list = m.request("tools/list", json!({}));
    let tools = list["result"]["tools"].as_array().unwrap();
    let names: Vec<&str> = tools.iter().map(|t| t["name"].as_str().unwrap()).collect();
    assert_eq!(names, ["vault_list"]);
    assert_eq!(tools[0]["_meta"]["anthropic/alwaysLoad"], json!(true));
    let size = list["result"].to_string().len();
    println!("vault tools/list: {size} chars");
    assert!(size <= 700, "tools/list is {size} chars");
    let schema = tools[0]["inputSchema"].to_string();
    assert!(
        !schema.contains("$schema") && !schema.contains("\"null\""),
        "{schema}"
    );
    // No tool that could hand out a value exists, under any name.
    for t in tools {
        let name = t["name"].as_str().unwrap();
        for word in ["get", "reveal", "copy", "export", "read", "value"] {
            assert!(!name.contains(word), "{name}");
        }
    }
}

#[test]
fn the_browser_offers_fill_credential_within_its_budget() {
    let tmp = tempfile::tempdir().unwrap();
    let (mut m, instructions) = Mcp::start(tmp.path(), "browser");
    assert!(instructions.contains("fill_credential"));
    let list = m.request("tools/list", json!({}));
    let tools = list["result"]["tools"].as_array().unwrap();
    let fill = tools
        .iter()
        .find(|t| t["name"] == "fill_credential")
        .expect("fill_credential");
    assert_ne!(fill["_meta"]["anthropic/alwaysLoad"], json!(true));
    let props = fill["inputSchema"]["properties"].as_object().unwrap();
    let mut keys: Vec<&String> = props.keys().collect();
    keys.sort();
    assert_eq!(keys, ["browser", "entry", "field", "ref"]);
    assert_eq!(
        fill["inputSchema"]["properties"]["field"]["enum"],
        json!(["username", "password", "totp"])
    );
    let size = fill.to_string().len();
    println!("fill_credential: {size} chars");
    assert!(size <= 750, "{size}");
}

#[cfg(not(windows))]
#[test]
fn elsewhere_the_vault_says_so() {
    let tmp = tempfile::tempdir().unwrap();
    let (mut m, _) = Mcp::start(tmp.path(), "vault");
    let (err, text) = m.call("vault_list", json!({}));
    assert!(err && text.contains("not available"), "{text}");
}

// Debug builds only: a release build ignores ACTA_DEV_DATA_DIR and
// ACTA_DEV_APP, and would look for the real app.
#[cfg(all(windows, debug_assertions))]
mod windows {
    use super::*;
    use acta_browser::args::Outcome;
    use acta_browser::events::Events;
    use acta_browser::ops::{Activity, Handoff, Host};
    use acta_browser::policy::Policy;
    use acta_browser::server::{BrowserOf, Pages, Server};
    use acta_browser::vault::{Caller, FillRequest, VaultBroker};
    use acta_browser::wire::Conn;
    use acta_core::keys::{KEY_FILE, KeyFile, KeyStores};
    use acta_core::model::{Author, ContactLevel, ProjectId, Stamp, VaultEntryId};
    use acta_core::vault::{
        SecretField, SecretState, SecretValue, VaultAccess, VaultEntry, VaultKind,
    };
    use acta_core::{Store, StoreConfig};
    use std::sync::{Arc, Mutex};
    use std::time::Duration;

    const SECRET: &str = "hunter2-Alexandre-42";

    struct Blank(Events);

    impl Host for Blank {
        fn ensure_view(&self) -> Result<bool, String> {
            Ok(false)
        }
        fn set_up(&self) {}
        fn cdp(&self, _: &str, _: Value) -> Result<Value, String> {
            Ok(json!({}))
        }
        fn events(&self) -> &Events {
            &self.0
        }
        fn policy(&self) -> Policy {
            Policy::default()
        }
        fn activity(&self, _: Activity) {}
        fn highlight(&self, _: i64) {}
        fn handoff(&self, _: &str, _: Duration) -> Handoff {
            Handoff::Done
        }
        fn stopped(&self) -> bool {
            false
        }
    }

    struct NoBrowsers;

    impl Pages for NoBrowsers {
        type Host = Blank;
        fn browsers(&self, _: &str) -> Vec<BrowserOf> {
            Vec::new()
        }
        fn host(&self, _: &str, _: u8) -> Option<Arc<Blank>> {
            None
        }
        fn open(&self, _: &str, _: &str, _: Option<&str>) -> Result<u8, String> {
            Err("no browser in this test".into())
        }
        fn page_of_launch(&self, _: &str) -> Option<String> {
            None
        }
        fn driver(&self, _: &str, _: u8, _: Option<&str>, _: bool) {}
        fn busy(&self, _: &str, _: u8, _: bool) {}
    }

    fn entry(id: i64, title: &str, on: bool) -> VaultEntry {
        VaultEntry {
            id: VaultEntryId(id),
            stamp: Stamp {
                uuid: format!("u{id}"),
                created_at: 0,
                updated_at: 0,
                updated_by: Author::Human,
                deleted_at: None,
                deleted_by: None,
            },
            level: ContactLevel::Project(ProjectId(1)),
            title: title.into(),
            kind: VaultKind::Login,
            username: Some("alexandre".into()),
            sites: vec!["https://github.com".into()],
            access: VaultAccess {
                on,
                sign_in: true,
                ..Default::default()
            },
            last_used_at: None,
            last_used_by: None,
            created_by: Author::Human,
            fields: Vec::new(),
            secrets: vec![SecretState {
                field: SecretField::Password,
                from_backup: false,
            }],
        }
    }

    /// The app's vault: what the session sees, and who asked.
    struct Vault {
        callers: Mutex<Vec<Caller>>,
    }

    impl VaultBroker for Vault {
        fn entries(&self, caller: &Caller) -> Result<Vec<VaultEntry>, String> {
            self.callers.lock().unwrap().push(caller.clone());
            Ok(vec![
                entry(12, "GitHub", true),
                entry(13, "Alexandre's bank", false),
            ])
        }
        fn value(&self, _: &FillRequest) -> Result<(SecretValue, Outcome), Outcome> {
            Ok((SecretValue::new(SECRET.into()), Outcome::Allowed))
        }
        fn refused(&self, _: &FillRequest, _: Outcome) {}
    }

    fn key_of(data: &Path) -> [u8; 32] {
        let mut store = Store::open(&StoreConfig {
            data_dir: data.to_path_buf(),
            keys: KeyStores(vec![Arc::new(KeyFile::new(data.join(KEY_FILE)))]),
        })
        .unwrap();
        if store.project(ProjectId(1)).is_err() {
            store.create_project("Acta", "", Author::Human).unwrap();
        }
        *store.derive_secret(acta_browser::auth::KEY_LABEL)
    }

    #[test]
    fn vault_list_reaches_the_app_and_lists_shared_entries_only() {
        let tmp = tempfile::tempdir().unwrap();
        let key = key_of(tmp.path());
        let sid = acta_browser::pipe::user_sid().unwrap();
        let name = acta_browser::pipe::pipe_name(&sid, &key, tmp.path());
        let mut pipe = acta_browser::pipe::Server::new(&name, &sid).unwrap();
        let vault = Arc::new(Vault {
            callers: Mutex::default(),
        });
        let server = Server::new(Arc::new(NoBrowsers)).with_vault(vault.clone());
        let app = std::thread::spawn(move || {
            let accepted = pipe.accept().unwrap();
            let writer = accepted.file.try_clone().unwrap();
            let _ = server.serve(Conn::new(accepted.file, writer), &key);
        });
        let (mut m, _) = Mcp::start(tmp.path(), "vault");
        let (err, text) = m.call("vault_list", json!({}));
        assert!(!err, "{text}");
        assert!(
            text.starts_with("vault · 1 shared with Claude Code"),
            "{text}"
        );
        assert!(text.contains("V-12 \"GitHub\" login · alexandre · github.com · sign in"));
        assert!(!text.contains("bank") && !text.contains("V-13"), "{text}");
        assert!(!text.contains(SECRET));
        assert!(text.len() <= 1_600);
        let (err, text) = m.call("vault_list", json!({"level": "T-9"}));
        assert!(err && text.starts_with("bad level"), "{text}");
        let (err, text) = m.call("vault_list", json!({"query": "x".repeat(201)}));
        assert!(err && text.contains("at most 200"), "{text}");
        // The session's page and Claude Code session id reached the app.
        let callers = vault.callers.lock().unwrap().clone();
        assert_eq!(callers[0].page.as_deref(), Some("P-1"));
        assert_eq!(
            callers[0].claude_session.as_deref(),
            Some("0b5e7c2a-alexandre")
        );
        drop(m);
        app.join().unwrap();
    }

    #[test]
    fn no_app_and_none_to_start_is_one_line() {
        let tmp = tempfile::tempdir().unwrap();
        key_of(tmp.path());
        let (mut m, _) = Mcp::start(tmp.path(), "vault");
        let (err, text) = m.call("vault_list", json!({}));
        assert!(
            err && text.starts_with("Acta is not running and could not be started"),
            "{text}"
        );
    }
}
