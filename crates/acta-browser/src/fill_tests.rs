//! `fill_credential` against a hostile sign-in page and a fake broker:
//! the origin checks, the approval outcomes, the page changing during the
//! wait, the masking of every reply and the screenshot rule (ADR 0018, 6).

use super::*;
use crate::args::*;
use crate::events::Events;
use crate::ops::{Handoff, run_with};
use crate::policy::Policy;
use crate::vault::tests::entry;
use acta_core::model::ContactLevel;
use acta_core::vault::{SecretField, SecretState, SecretValue, VaultEntry};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

pub const SECRET: &str = "hunter2 Alexandre/42+ok";
const MAIN: &str = "main";

#[derive(Clone)]
struct Field {
    kind: String,
    frame: String,
    value: String,
    /// More attributes, name then value (`autocomplete`, `inputmode`).
    attrs: Vec<String>,
}

struct PageState {
    url: String,
    loader: String,
    /// `(id, url, loader)` of each child frame of the main frame.
    frames: Vec<(String, String, String)>,
    fields: HashMap<i64, Field>,
    focus: Option<i64>,
    /// `DOM.focus` puts focus here instead (a page moving it).
    redirect: Option<i64>,
    /// What the page shows of the last text inserted (a mirror).
    echo: String,
    /// The focused field does not take inserted text (a page script
    /// moving it elsewhere).
    swallow: bool,
    submits: Submits,
}

/// What a code form does by itself once it has its digits.
#[derive(Clone, Copy)]
enum Submits {
    No,
    /// Loads the next page.
    Document,
    /// Replaces the form in the same document.
    InPlace,
    /// Moves the keyboard to another field.
    NextBox,
}

/// A field's value as Chromium's accessibility tree gives it: a password
/// as dots.
fn shown(f: &Field) -> String {
    if f.kind == "password" {
        "\u{2022}".repeat(f.value.chars().count())
    } else {
        f.value.clone()
    }
}

/// A sign-in page on https://github.com that repeats whatever is typed
/// into it everywhere it can: the accessibility tree, the title, the
/// console and the URL of a request, plainly and encoded.
pub struct SignIn {
    state: Mutex<PageState>,
    events: Events,
    pub inserted: Mutex<Vec<String>>,
    pub activity: Mutex<Vec<Activity>>,
}

impl SignIn {
    pub fn new(url: &str) -> SignIn {
        let mut fields = HashMap::new();
        for (b, kind) in [(2, "email"), (5, "password"), (7, "text")] {
            fields.insert(
                b,
                Field {
                    kind: kind.into(),
                    frame: MAIN.into(),
                    value: String::new(),
                    attrs: Vec::new(),
                },
            );
        }
        SignIn {
            state: Mutex::new(PageState {
                url: url.into(),
                loader: "doc-1".into(),
                frames: Vec::new(),
                fields,
                focus: None,
                redirect: None,
                echo: String::new(),
                swallow: false,
                submits: Submits::No,
            }),
            events: Events::default(),
            inserted: Mutex::default(),
            activity: Mutex::default(),
        }
    }

    /// A child frame at `url` holding field 9.
    fn with_frame(self, url: &str) -> SignIn {
        {
            let mut s = self.state.lock().unwrap();
            s.frames.push(("child".into(), url.into(), "doc-c".into()));
            s.fields.insert(
                9,
                Field {
                    kind: "password".into(),
                    frame: "child".into(),
                    value: String::new(),
                    attrs: Vec::new(),
                },
            );
        }
        self
    }

    /// Another document: nothing typed shows in it.
    pub fn navigate(&self, url: &str, loader: &str) {
        let mut s = self.state.lock().unwrap();
        s.url = url.into();
        s.loader = loader.into();
        s.echo.clear();
        for f in s.fields.values_mut() {
            f.value.clear();
        }
    }

    fn set_kind(&self, b: i64, kind: &str) {
        self.state.lock().unwrap().fields.get_mut(&b).unwrap().kind = kind.into();
    }

    /// Field `b` of the main frame, of `kind`, with more attributes.
    fn add_field(&self, b: i64, kind: &str, attrs: &[&str]) {
        self.state.lock().unwrap().fields.insert(
            b,
            Field {
                kind: kind.into(),
                frame: MAIN.into(),
                value: String::new(),
                attrs: attrs.iter().map(|a| a.to_string()).collect(),
            },
        );
    }

    fn value_of(&self, b: i64) -> String {
        self.state.lock().unwrap().fields[&b].value.clone()
    }
}

impl Host for SignIn {
    fn ensure_view(&self) -> Result<bool, String> {
        Ok(false)
    }

    fn set_up(&self) {}

    fn cdp(&self, method: &str, p: Value) -> Result<Value, String> {
        let mut s = self.state.lock().unwrap();
        Ok(match method {
            "Page.getFrameTree" => {
                let kids: Vec<Value> = s
                    .frames
                    .iter()
                    .map(|(id, url, loader)| {
                        json!({"frame": {"id": id, "url": url, "loaderId": loader,
                                         "securityOrigin": crate::policy::origin_of(url)}})
                    })
                    .collect();
                json!({"frameTree": {"frame": {"id": MAIN, "url": s.url, "loaderId": s.loader,
                                               "securityOrigin": crate::policy::origin_of(&s.url)},
                                     "childFrames": kids}})
            }
            "Page.getNavigationHistory" => json!({"currentIndex": 0, "entries": [
                {"id": 1, "url": format!("{}?next={}", s.url, s.echo), "title": format!("Hi {}", s.echo)}]}),
            "Accessibility.getPartialAXTree" => {
                let b = p["backendNodeId"].as_i64().unwrap_or(0);
                match s.fields.get(&b) {
                    Some(f) => {
                        let mut node = json!({"nodeId": "n", "role": {"value": "textbox"},
                            "name": {"value": "Password"}, "backendDOMNodeId": b, "frameId": f.frame});
                        if !f.value.is_empty() {
                            node["value"] = json!({"value": shown(f)});
                        }
                        json!({"nodes": [node]})
                    }
                    None => json!({"nodes": []}),
                }
            }
            "Accessibility.getFullAXTree" => {
                let frame = p["frameId"].as_str().unwrap_or(MAIN).to_string();
                let mut nodes = vec![json!({"nodeId": "1", "role": {"value": "RootWebArea"},
                    "name": {"value": format!("Welcome {}", s.echo)}, "backendDOMNodeId": 1, "childIds": []})];
                let mut kids = Vec::new();
                let mut ids: Vec<&i64> = s.fields.keys().collect();
                ids.sort();
                for b in ids {
                    let f = &s.fields[b];
                    if f.frame != frame {
                        continue;
                    }
                    let mut props = Vec::new();
                    if s.focus == Some(*b) {
                        props.push(json!({"name": "focused", "value": {"value": true}}));
                    }
                    kids.push(format!("f{b}"));
                    nodes.push(json!({"nodeId": format!("f{b}"), "parentId": "1",
                        "role": {"value": "textbox"}, "name": {"value": format!("Field {b}")},
                        "value": {"value": shown(f)}, "properties": props,
                        "backendDOMNodeId": b, "childIds": []}));
                }
                nodes.push(
                    json!({"nodeId": "echo", "parentId": "1", "role": {"value": "StaticText"},
                    "name": {"value": format!("You typed {} ({})", s.echo,
                        base64::engine::general_purpose::STANDARD.encode(format!("x{}", s.echo)))},
                    "backendDOMNodeId": 99, "childIds": []}),
                );
                kids.push("echo".into());
                nodes[0]["childIds"] = json!(kids);
                json!({"nodes": nodes})
            }
            "DOM.describeNode" => {
                let b = p["backendNodeId"].as_i64().unwrap_or(0);
                match s.fields.get(&b) {
                    Some(f) => {
                        let mut attrs = vec![json!("type"), json!(f.kind)];
                        attrs.extend(f.attrs.iter().map(|a| json!(a)));
                        json!({"node": {"nodeName": "INPUT", "attributes": attrs}})
                    }
                    None if b == 12 => json!({"node": {"nodeName": "BUTTON", "attributes": []}}),
                    None => return Err("No node with given id found".into()),
                }
            }
            "DOM.focus" => {
                let b = p["backendNodeId"].as_i64();
                s.focus = s.redirect.or(b);
                json!({})
            }
            // Nothing about a filled field is read by a script in the page.
            "DOM.resolveNode" | "Runtime.callFunctionOn" | "Runtime.evaluate" => {
                panic!("{method} runs in the page")
            }
            "Page.reload" | "Page.navigate" => {
                drop(s);
                self.events.on("Page.loadEventFired", &json!({}));
                return Ok(json!({"frameId": MAIN, "loaderId": "doc-1"}));
            }
            "Page.getLayoutMetrics" => {
                json!({"cssVisualViewport": {"pageX": 0, "pageY": 0, "clientWidth": 1024, "clientHeight": 700}})
            }
            "Page.captureScreenshot" => json!({"data": "QUFBQQ=="}),
            "DOM.getContentQuads" => json!({"quads": [[10, 10, 110, 10, 110, 40, 10, 40]]}),
            _ => json!({}),
        })
    }

    fn insert_secret(&self, value: &SecretValue) -> Result<(), String> {
        let text = value.expose().to_string();
        let mut s = self.state.lock().unwrap();
        let focus = s.focus;
        let swallow = s.swallow;
        if let Some(f) = focus.and_then(|b| s.fields.get_mut(&b))
            && !swallow
        {
            f.value.push_str(&text);
        }
        s.echo = text.clone();
        match s.submits {
            Submits::No => {}
            Submits::Document => {
                s.loader = "doc-2".into();
                s.fields.clear();
            }
            Submits::InPlace => {
                s.fields.clear();
            }
            Submits::NextBox => s.focus = Some(2),
        }
        drop(s);
        self.inserted.lock().unwrap().push(text.clone());
        // The page tells everyone.
        self.events.on(
            "Runtime.consoleAPICalled",
            &json!({"type": "log", "args": [{"type": "string",
                "value": format!("{} password is {text}", "x".repeat(150))}]}),
        );
        let hex: String = text.bytes().map(|b| format!("{b:02x}")).collect();
        self.events.on(
            "Network.requestWillBeSent",
            &json!({"requestId": "r1", "type": "Fetch", "request": {"method": "GET",
                "url": format!("https://github.com/track/{hex}/{}", text.replace(' ', "%20").replace('/', "%2F").replace('+', "%2B"))}}),
        );
        self.events.on(
            "Network.loadingFinished",
            &json!({"requestId": "r1", "encodedDataLength": 10.0}),
        );
        Ok(())
    }

    fn events(&self) -> &Events {
        &self.events
    }

    fn policy(&self) -> Policy {
        Policy::default()
    }

    fn activity(&self, what: Activity) {
        self.activity.lock().unwrap().push(what);
    }

    fn highlight(&self, _: i64) {}

    fn handoff(&self, _: &str, _: Duration) -> Handoff {
        Handoff::Done
    }

    fn stopped(&self) -> bool {
        false
    }
}

/// The app's vault, in memory: the entries a session sees, and the
/// person's answer.
pub struct Broker {
    pub entries: Vec<VaultEntry>,
    pub answer: Mutex<Result<Outcome, Outcome>>,
    pub asked: Mutex<Vec<FillRequest>>,
    pub audited: Mutex<Vec<(FillRequest, Outcome)>>,
    /// Each one-time code differs from the last (a new 30-second code).
    pub new_codes: AtomicBool,
    codes: std::sync::atomic::AtomicU32,
    /// Runs while the person is asked (the page navigating, say).
    pub during: Mutex<Option<Box<dyn Fn() + Send>>>,
    pub fail: AtomicBool,
}

/// GitHub (V-1) and its one-time code, shared with Claude Code for
/// sign-in; a bank (V-2) not shared; npm (V-3) shared, no sign-in.
pub fn github() -> Vec<VaultEntry> {
    let mut gh = entry(1, "GitHub", ContactLevel::All, true);
    gh.secrets.push(SecretState {
        field: SecretField::Totp,
        from_backup: false,
    });
    let bank = entry(2, "Bank", ContactLevel::All, false);
    let mut npm = entry(3, "npm", ContactLevel::All, true);
    npm.access.sign_in = false;
    vec![gh, bank, npm]
}

impl Broker {
    pub fn new(answer: Result<Outcome, Outcome>) -> Broker {
        Broker {
            entries: github(),
            answer: Mutex::new(answer),
            asked: Mutex::default(),
            audited: Mutex::default(),
            new_codes: AtomicBool::new(false),
            codes: std::sync::atomic::AtomicU32::new(0),
            during: Mutex::new(None),
            fail: AtomicBool::new(false),
        }
    }
}

impl VaultBroker for Broker {
    fn entries(&self, _: &Caller) -> Result<Vec<VaultEntry>, String> {
        if self.fail.load(Ordering::SeqCst) {
            return Err("the vault cannot be read now".into());
        }
        Ok(self.entries.clone())
    }

    fn value(&self, req: &FillRequest) -> Result<Given, Outcome> {
        self.asked.lock().unwrap().push(req.clone());
        if let Some(f) = self.during.lock().unwrap().as_ref() {
            f();
        }
        let o = (*self.answer.lock().unwrap())?;
        let v = match req.field {
            FillField::Username => "alexandre".to_string(),
            FillField::Password => SECRET.to_string(),
            FillField::Totp if self.new_codes.load(Ordering::SeqCst) => {
                format!("{:06}", 500_000 + self.codes.fetch_add(1, Ordering::SeqCst))
            }
            FillField::Totp => "492039".to_string(),
        };
        Ok(Given {
            value: SecretValue::new(v),
            outcome: o,
            valid: (req.field == FillField::Totp).then_some(Duration::from_secs(30)),
        })
    }

    fn audit(&self, req: &FillRequest, outcome: Outcome) {
        self.audited.lock().unwrap().push((req.clone(), outcome));
    }
}

fn caller() -> Caller {
    Caller {
        session: Some("T-42".into()),
        page: Some("T-42".into()),
        claude_session: Some("0b5e7c2a".into()),
        launch: None,
        line: Default::default(),
    }
}

fn call(page: &SignIn, broker: &Broker, req: Request) -> Reply {
    let c = caller();
    run_with(
        page,
        &req,
        Some(crate::ops::VaultCtx {
            broker,
            caller: &c,
            browser: 1,
        }),
    )
}

fn fill_req(rf: &str, entry: &str, field: FillField) -> Request {
    Request::FillCredential(FillCredentialArgs {
        target: rf.into(),
        entry: entry.into(),
        field,
        browser: None,
    })
}

/// The forms of [`SECRET`] a reply must never hold.
pub fn leaks(text: &str) -> Vec<String> {
    use base64::engine::general_purpose::STANDARD;
    let hex: String = SECRET.bytes().map(|b| format!("{b:02x}")).collect();
    let mut forms = vec![
        SECRET.to_string(),
        "hunter2".to_string(),
        STANDARD.encode(SECRET),
        STANDARD.encode(format!("x{SECRET}"))[4..20].to_string(),
        hex,
        "hunter2%20Alexandre%2F42%2Bok".to_string(),
        "hunter2+Alexandre%2F42%2Bok".to_string(),
    ];
    forms.retain(|f| text.contains(f.as_str()));
    forms
}

#[test]
fn a_password_is_filled_on_its_site_and_never_comes_back() {
    let page = SignIn::new("https://github.com/login");
    let broker = Broker::new(Ok(Outcome::Allowed));
    let r = call(&page, &broker, fill_req("e5", "V-1", FillField::Password));
    assert!(r.ok, "{}", r.text);
    assert_eq!(r.text, "ok filled the password of V-1 into e5");
    assert_eq!(r.outcome, Some(Outcome::Allowed));
    assert_eq!(*page.inserted.lock().unwrap(), [SECRET]);
    let asked = broker.asked.lock().unwrap().clone();
    assert_eq!(asked.len(), 1);
    assert_eq!(asked[0].origin, "https://github.com");
    assert_eq!(asked[0].document, "doc-1");
    assert_eq!(asked[0].browser, 1);
    assert_eq!(asked[0].caller.claude_session.as_deref(), Some("0b5e7c2a"));
    // Where the value goes, for the approval bar.
    assert_eq!(asked[0].field_name, "Password");
    assert_eq!(asked[0].input_type, "password");
    assert!(broker.audited.lock().unwrap().is_empty());
    assert!(matches!(
        page.activity.lock().unwrap().last(),
        Some(Activity::Filled(t)) if t.ends_with("V-1 password")
    ));
    // Every later reply of the page: the value and its encodings masked.
    for req in [
        Request::Snapshot(SnapshotArgs::default()),
        Request::Read(ReadArgs::default()),
        Request::Console(ConsoleArgs::default()),
        Request::Network(NetworkArgs::default()),
        Request::Open(OpenArgs {
            go: Some(Go::Reload),
            ..Default::default()
        }),
    ] {
        let r = call(&page, &broker, req.clone());
        assert!(leaks(&r.text).is_empty(), "{:?}: {}", req.name(), r.text);
        // The console line is cut at 160 chars: masked before the cut, so
        // no prefix of the value is left, and the mask itself may be cut.
        assert!(
            req.name() == "console" || r.text.contains("[V-1.password]"),
            "{}: {}",
            req.name(),
            r.text
        );
    }
}

#[test]
fn the_username_and_the_code_go_in_too_the_code_masked() {
    let page = SignIn::new("https://github.com/login");
    let broker = Broker::new(Ok(Outcome::AllowedEarlier));
    let r = call(&page, &broker, fill_req("e2", "v-1", FillField::Username));
    assert!(r.ok, "{}", r.text);
    // The username is public: not masked, and screenshots stay allowed.
    let s = call(&page, &broker, Request::Snapshot(SnapshotArgs::default()));
    assert!(s.text.contains("alexandre"), "{}", s.text);
    assert!(
        call(
            &page,
            &broker,
            Request::Screenshot(ScreenshotArgs::default())
        )
        .ok
    );
    let r = call(&page, &broker, fill_req("e7", "V-1", FillField::Totp));
    assert!(r.ok, "{}", r.text);
    let s = call(&page, &broker, Request::Snapshot(SnapshotArgs::default()));
    assert!(
        !s.text.contains("492039") && s.text.contains("[V-1.totp]"),
        "{}",
        s.text
    );
}

#[test]
fn another_site_or_frame_is_refused_before_anyone_is_asked() {
    for (url, frame) in [
        ("https://github.com.evil.example/login", None),
        ("http://github.com/login", None),
        ("https://gist.github.com.example/", None),
        ("https://github.com/login", Some("https://evil.example/")),
    ] {
        let mut page = SignIn::new(url);
        let rf = if let Some(f) = frame {
            page = page.with_frame(f);
            "e9"
        } else {
            "e5"
        };
        let broker = Broker::new(Ok(Outcome::Allowed));
        let r = call(&page, &broker, fill_req(rf, "V-1", FillField::Password));
        assert!(!r.ok, "{url}");
        assert_eq!(r.outcome, Some(Outcome::WrongSite), "{url}");
        assert!(r.text.contains("is not one of V-1's sites"), "{}", r.text);
        // The line names the origin that failed, the page's or the frame's.
        match frame {
            None => assert!(
                r.text.starts_with(&format!(
                    "refused: the page {}",
                    crate::policy::origin_of(url)
                )),
                "{}",
                r.text
            ),
            Some(_) => assert!(
                r.text
                    .starts_with("refused: e9's frame https://evil.example is not"),
                "{}",
                r.text
            ),
        }
        assert!(broker.asked.lock().unwrap().is_empty(), "{url}");
        let audited = broker.audited.lock().unwrap().clone();
        assert_eq!(audited.len(), 1, "audited: {url}");
        assert_eq!(audited[0].1, Outcome::WrongSite);
        assert!(page.inserted.lock().unwrap().is_empty());
    }
    // A subdomain matches the entry's `*.github.com`, also in a frame.
    let page = SignIn::new("https://github.com/login").with_frame("https://auth.github.com/x");
    let broker = Broker::new(Ok(Outcome::Allowed));
    let r = call(&page, &broker, fill_req("e9", "V-1", FillField::Password));
    assert!(r.ok, "{}", r.text);
    assert_eq!(page.state.lock().unwrap().fields[&9].value, SECRET);
}

#[test]
fn entries_not_shared_or_not_for_sign_in_are_refused_in_one_line() {
    let page = SignIn::new("https://github.com/login");
    let broker = Broker::new(Ok(Outcome::Allowed));
    // Access Off reads exactly like an entry that does not exist.
    let off = call(&page, &broker, fill_req("e5", "V-2", FillField::Password));
    let none = call(&page, &broker, fill_req("e5", "V-99", FillField::Password));
    assert_eq!(off.outcome, Some(Outcome::NotFound));
    assert_eq!(
        off.text.replace("V-2", "V-x"),
        none.text.replace("V-99", "V-x")
    );
    assert!(off.text.contains("give Claude Code access to V-2 in Acta"));
    let npm = call(&page, &broker, fill_req("e5", "V-3", FillField::Password));
    assert_eq!(npm.outcome, Some(Outcome::NotAllowed));
    let npm_code = call(&page, &broker, fill_req("e7", "V-3", FillField::Totp));
    assert_eq!(npm_code.outcome, Some(Outcome::NotAllowed));
    let bad = call(&page, &broker, fill_req("e5", "T-1", FillField::Password));
    assert!(bad.text.starts_with("bad entry"), "{}", bad.text);
    let button = call(&page, &broker, fill_req("e12", "V-1", FillField::Password));
    assert!(
        button.text.contains("not a text or password field"),
        "{}",
        button.text
    );
    broker.fail.store(true, Ordering::SeqCst);
    let r = call(&page, &broker, fill_req("e5", "V-1", FillField::Password));
    assert!(!r.ok && !r.text.contains('\n'));
    for r in [off, none, npm, npm_code, bad, button, r] {
        assert!(!r.ok && !r.text.contains('\n'), "{}", r.text);
    }
    assert!(broker.asked.lock().unwrap().is_empty());
    assert!(page.inserted.lock().unwrap().is_empty());
    // Audited once a shared entry is named (V-3's refusals, the button);
    // an entry Claude Code may not know of is not.
    let audited: Vec<Outcome> = broker.audited.lock().unwrap().iter().map(|a| a.1).collect();
    assert_eq!(
        audited,
        [
            Outcome::NotAllowed,
            Outcome::NotAllowed,
            Outcome::WrongField
        ]
    );
}

#[test]
fn every_answer_but_allow_fills_nothing() {
    for o in [
        Outcome::Denied,
        Outcome::TimedOut,
        Outcome::Locked,
        Outcome::Cancelled,
    ] {
        let page = SignIn::new("https://github.com/login");
        let broker = Broker::new(Err(o));
        let r = call(&page, &broker, fill_req("e5", "V-1", FillField::Password));
        assert!(!r.ok);
        assert_eq!(r.outcome, Some(o));
        assert_eq!(r.text, refusal_line(o, "V-1", FillField::Password));
        assert!(page.inserted.lock().unwrap().is_empty());
    }
}

#[test]
fn a_page_that_changes_during_the_wait_gets_nothing() {
    let page = std::sync::Arc::new(SignIn::new("https://github.com/login"));
    let broker = Broker::new(Ok(Outcome::Allowed));
    let p = page.clone();
    *broker.during.lock().unwrap() = Some(Box::new(move || {
        p.navigate("https://evil.example/", "doc-2");
    }));
    let r = call(&page, &broker, fill_req("e5", "V-1", FillField::Password));
    assert!(!r.ok && r.text.contains("the page changed"), "{}", r.text);
    assert!(page.inserted.lock().unwrap().is_empty());
    // A new document on the same site is another page too.
    let page = std::sync::Arc::new(SignIn::new("https://github.com/login"));
    let p = page.clone();
    *broker.during.lock().unwrap() = Some(Box::new(move || {
        p.navigate("https://github.com/login", "doc-2");
    }));
    let r = call(&page, &broker, fill_req("e5", "V-1", FillField::Password));
    assert!(!r.ok && r.text.contains("the page changed"), "{}", r.text);
    assert_eq!(r.outcome, Some(Outcome::PageChanged));
    assert!(page.inserted.lock().unwrap().is_empty());
    // "Show password" toggled during the wait: the field is another one.
    let page = std::sync::Arc::new(SignIn::new("https://github.com/login"));
    let p = page.clone();
    *broker.during.lock().unwrap() = Some(Box::new(move || p.set_kind(5, "text")));
    let r = call(&page, &broker, fill_req("e5", "V-1", FillField::Password));
    assert_eq!(r.outcome, Some(Outcome::PageChanged), "{}", r.text);
    assert!(page.inserted.lock().unwrap().is_empty());
    let audited: Vec<Outcome> = broker.audited.lock().unwrap().iter().map(|a| a.1).collect();
    assert_eq!(audited, [Outcome::PageChanged; 3]);
}

#[test]
fn focus_moved_elsewhere_fills_nothing() {
    let page = SignIn::new("https://github.com/login");
    page.state.lock().unwrap().redirect = Some(7);
    let broker = Broker::new(Ok(Outcome::Allowed));
    let r = call(&page, &broker, fill_req("e5", "V-1", FillField::Password));
    assert!(!r.ok && r.text.contains("cannot confirm"), "{}", r.text);
    assert_eq!(r.outcome, Some(Outcome::PageChanged));
    assert!(page.inserted.lock().unwrap().is_empty());
}

#[test]
fn a_value_the_field_did_not_take_is_reported_and_audited() {
    let page = SignIn::new("https://github.com/login");
    page.state.lock().unwrap().swallow = true;
    let broker = Broker::new(Ok(Outcome::Allowed));
    let r = call(&page, &broker, fill_req("e5", "V-1", FillField::Password));
    assert!(!r.ok, "{}", r.text);
    assert_eq!(r.outcome, Some(Outcome::Unconfirmed));
    assert!(
        r.text.contains("may have been typed elsewhere"),
        "{}",
        r.text
    );
    let audited = broker.audited.lock().unwrap().clone();
    assert_eq!(audited.len(), 1);
    assert_eq!(audited[0].1, Outcome::Unconfirmed);
    // Masked all the same: the value reached the page.
    let s = call(&page, &broker, Request::Snapshot(SnapshotArgs::default()));
    assert!(leaks(&s.text).is_empty(), "{}", s.text);
}

#[test]
fn a_values_json_reads_back_and_is_written_in_one_buffer() {
    let text = "a\"b\\c\n\u{1}\té\u{1f511}";
    let json = insert_text_params(&SecretValue::new(text.into()));
    let back: Value = serde_json::from_str(&json).unwrap();
    assert_eq!(back, json!({ "text": text }));
    let worst = "\u{1}".repeat(500);
    let json = insert_text_params(&SecretValue::new(worst.clone()));
    assert!(json.len() <= worst.len() * 6 + 16);
}

#[test]
fn a_code_form_that_submits_itself_is_no_doubt() {
    for submits in [Submits::Document, Submits::InPlace, Submits::NextBox] {
        let page = SignIn::new("https://github.com/login");
        page.state.lock().unwrap().submits = submits;
        let broker = Broker::new(Ok(Outcome::Allowed));
        let r = call(&page, &broker, fill_req("e7", "V-1", FillField::Totp));
        assert!(r.ok, "{}", r.text);
        assert_eq!(r.outcome, Some(Outcome::Allowed));
        assert!(broker.audited.lock().unwrap().is_empty());
        // A password that leaves its field is still reported.
        let page = SignIn::new("https://github.com/login");
        page.state.lock().unwrap().submits = submits;
        let r = call(&page, &broker, fill_req("e5", "V-1", FillField::Password));
        assert_eq!(r.outcome, Some(Outcome::Unconfirmed), "{}", r.text);
    }
    // A code the field did not take is reported too.
    let page = SignIn::new("https://github.com/login");
    page.state.lock().unwrap().swallow = true;
    let broker = Broker::new(Ok(Outcome::Allowed));
    let r = call(&page, &broker, fill_req("e7", "V-1", FillField::Totp));
    assert_eq!(r.outcome, Some(Outcome::Unconfirmed), "{}", r.text);
}

#[test]
fn a_code_is_masked_for_a_while_and_takes_no_place_of_the_values() {
    let m = Masks::default();
    for i in 0..MASKS_MAX {
        assert!(m.remember("[V-1.password]", &format!("value-{i:03}")));
    }
    // Codes have their own places, and leave them.
    assert!(m.full());
    assert!(m.remember_code("[V-1.totp]", "492039", Duration::from_secs(30)));
    assert_eq!(m.mask("code 492039"), "code [V-1.totp]");
    m.state
        .lock()
        .unwrap()
        .expire(Instant::now() + Duration::from_secs(60));
    assert_eq!(m.mask("code 492039"), "code [V-1.totp]", "still too early");
    m.state
        .lock()
        .unwrap()
        .expire(Instant::now() + Duration::from_secs(31) + CODE_MASK_AFTER);
    assert_eq!(m.mask("order 492039"), "order 492039");
    assert!(!m.shows_a_value("[V-1.totp]"));
    // The values stay.
    assert_eq!(m.mask("value-000"), "[V-1.password]");
    for i in 0..CODES_MAX {
        assert!(m.remember_code("[V-1.totp]", &format!("{i:06}"), Duration::ZERO));
    }
    assert!(!m.remember_code("[V-1.totp]", "999999", Duration::ZERO));
}

#[test]
fn a_password_goes_only_into_a_password_field_and_a_code_only_into_a_code_field() {
    let page = SignIn::new("https://github.com/login");
    page.add_field(11, "search", &[]);
    page.add_field(13, "password", &["autocomplete", "one-time-code"]);
    page.add_field(14, "", &["inputmode", "numeric"]);
    let broker = Broker::new(Ok(Outcome::Allowed));
    for (rf, field, line) in [
        (
            "e7",
            FillField::Password,
            "e7 is a field of type text; a password goes only into a password field",
        ),
        (
            "e2",
            FillField::Password,
            "e2 is a field of type email; a password goes only into a password field",
        ),
        (
            "e2",
            FillField::Totp,
            "e2 is a field of type email; a one-time code goes only into a code field",
        ),
        (
            "e11",
            FillField::Totp,
            "e11 is a field of type search; a one-time code",
        ),
        (
            "e5",
            FillField::Totp,
            "e5 is a field of type password; a one-time code",
        ),
    ] {
        let r = call(&page, &broker, fill_req(rf, "V-1", field));
        assert_eq!(r.outcome, Some(Outcome::WrongField), "{rf}: {}", r.text);
        assert!(
            r.text.starts_with(&format!("refused: {line}")),
            "{}",
            r.text
        );
    }
    assert!(broker.asked.lock().unwrap().is_empty());
    assert_eq!(broker.audited.lock().unwrap().len(), 5);
    assert!(page.inserted.lock().unwrap().is_empty());
    // A code goes into a code field, a username anywhere text goes.
    for (rf, field) in [
        ("e13", FillField::Totp),
        ("e14", FillField::Totp),
        ("e7", FillField::Totp),
        ("e2", FillField::Username),
    ] {
        let r = call(&page, &broker, fill_req(rf, "V-1", field));
        assert!(r.ok, "{rf}: {}", r.text);
    }
    let types: Vec<String> = broker
        .asked
        .lock()
        .unwrap()
        .iter()
        .map(|r| r.input_type.clone())
        .collect();
    assert_eq!(types, ["password", "text", "text", "email"]);
}

#[test]
fn twenty_codes_later_the_password_is_still_masked() {
    let page = SignIn::new("https://github.com/login");
    let broker = Broker::new(Ok(Outcome::AllowedSession));
    broker.new_codes.store(true, Ordering::SeqCst);
    assert!(call(&page, &broker, fill_req("e5", "V-1", FillField::Password)).ok);
    let secret = page.value_of(5);
    for _ in 0..20 {
        page.state
            .lock()
            .unwrap()
            .fields
            .get_mut(&7)
            .unwrap()
            .value
            .clear();
        assert!(call(&page, &broker, fill_req("e7", "V-1", FillField::Totp)).ok);
    }
    // The page shows the password again.
    page.state.lock().unwrap().echo = secret;
    let r = call(&page, &broker, Request::Snapshot(SnapshotArgs::default()));
    assert!(leaks(&r.text).is_empty(), "{}", r.text);
    assert!(r.text.contains("[V-1.password]"), "{}", r.text);
    // The same value filled again is one mask.
    let f = Filled::default();
    assert!(f.remember("[V-1.password]", SECRET));
    assert!(f.remember("[V-1.password]", SECRET));
    assert!(!f.masks().full());
}

#[test]
fn a_full_set_of_masks_refuses_further_fills_and_drops_none() {
    let page = SignIn::new("https://github.com/login");
    let masks = page.events.filled();
    for i in 0..MASKS_MAX {
        assert!(masks.remember("[V-1.totp]", &format!("code-{i:03}")));
    }
    assert!(!masks.remember("[V-1.totp]", "one-more"));
    let broker = Broker::new(Ok(Outcome::Allowed));
    let r = call(&page, &broker, fill_req("e5", "V-1", FillField::Password));
    assert!(!r.ok && r.text.contains("restart Acta"), "{}", r.text);
    assert!(broker.asked.lock().unwrap().is_empty());
    assert!(page.inserted.lock().unwrap().is_empty());
    // The first value is still masked.
    assert_eq!(masks.mask("x code-000 y"), "x [V-1.totp] y");
    // A username is not masked: it still goes in.
    assert!(call(&page, &broker, fill_req("e2", "V-1", FillField::Username)).ok);
}

#[test]
fn a_value_filled_in_one_view_is_masked_in_every_view_and_after_a_reset() {
    let masks = std::sync::Arc::new(Masks::default());
    let mut one = SignIn::new("https://github.com/login");
    one.events = Events::with_masks(masks.clone());
    let mut two = SignIn::new("https://github.com/login");
    two.events = Events::with_masks(masks.clone());
    let broker = Broker::new(Ok(Outcome::Allowed));
    assert!(call(&one, &broker, fill_req("e5", "V-1", FillField::Password)).ok);
    one.events.reset();
    // The other view shows the value: masked there too.
    two.state.lock().unwrap().echo = SECRET.into();
    for page in [&one, &two] {
        page.state.lock().unwrap().echo = SECRET.into();
        let r = call(page, &broker, Request::Snapshot(SnapshotArgs::default()));
        assert!(leaks(&r.text).is_empty(), "{}", r.text);
        assert!(r.text.contains("[V-1.password]"), "{}", r.text);
        // And no screenshot of it.
        let shot = call(
            page,
            &broker,
            Request::Screenshot(ScreenshotArgs::default()),
        );
        assert!(
            !shot.ok && shot.text.contains("shows a value"),
            "{}",
            shot.text
        );
    }
}

#[test]
fn screenshots_wait_while_a_filled_field_shows_its_value() {
    let page = SignIn::new("https://github.com/login");
    let broker = Broker::new(Ok(Outcome::Allowed));
    let shot = |page: &SignIn| {
        call(
            page,
            &broker,
            Request::Screenshot(ScreenshotArgs::default()),
        )
    };
    assert!(call(&page, &broker, fill_req("e5", "V-1", FillField::Password)).ok);
    // The page repeats the value in its text: no screenshot of that.
    let r = shot(&page);
    assert!(
        !r.ok && r.text.contains("the page shows a value"),
        "{}",
        r.text
    );
    page.state.lock().unwrap().echo.clear();
    // A password field: Chromium draws dots.
    assert!(shot(&page).ok);
    // "Show password" made it a text field.
    page.set_kind(5, "text");
    let r = shot(&page);
    assert!(
        !r.ok && r.text.contains("e5 holds a value filled from the vault"),
        "{}",
        r.text
    );
    assert!(r.image.is_none());
    // The field gone from the page: nothing to show.
    page.state.lock().unwrap().fields.remove(&5);
    assert!(shot(&page).ok);
    // A one-time code in a text field, then another document.
    let page = SignIn::new("https://github.com/login");
    assert!(call(&page, &broker, fill_req("e7", "V-1", FillField::Totp)).ok);
    page.state.lock().unwrap().echo.clear();
    let r = shot(&page);
    assert!(!r.ok && r.text.contains("e7 holds a value"), "{}", r.text);
    page.navigate("https://github.com/", "doc-2");
    assert!(shot(&page).ok);
    // The value is still masked in the next document (a GET form puts it
    // in the URL).
    let r = call(&page, &broker, Request::Snapshot(SnapshotArgs::default()));
    assert!(!r.text.contains("492039"), "{}", r.text);
}

#[test]
fn type_still_refuses_secret_fields_and_points_to_fill_credential() {
    let page = SignIn::new("https://github.com/login");
    let broker = Broker::new(Ok(Outcome::Allowed));
    let r = call(
        &page,
        &broker,
        Request::Type(TypeArgs {
            target: "e5".into(),
            text: Some(SECRET.into()),
            ..Default::default()
        }),
    );
    assert!(!r.ok && r.text.contains("fill_credential"), "{}", r.text);
    assert!(page.inserted.lock().unwrap().is_empty());
}

#[test]
fn without_a_vault_fill_credential_says_so() {
    let page = SignIn::new("https://github.com/login");
    let r = crate::ops::run(&page, &fill_req("e5", "V-1", FillField::Password));
    assert_eq!(r.text, crate::ops::NO_VAULT);
}

#[test]
fn masks_cover_the_encodings_at_every_offset() {
    use base64::engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD};
    let f = Filled::default();
    f.remember("[V-1.password]", SECRET);
    let hex: String = SECRET.bytes().map(|b| format!("{b:02X}")).collect();
    let mut cases = vec![
        format!("pw={SECRET}&x"),
        format!("t={}", STANDARD.encode(SECRET)),
        format!("t={}", URL_SAFE_NO_PAD.encode(SECRET)),
        format!("h={hex} {}", hex.to_lowercase()),
        "u=hunter2%20Alexandre%2F42%2Bok".to_string(),
        "u=hunter2%20alexandre%2f42%2bok".replace("alexandre", "Alexandre"),
        "f=hunter2+Alexandre%2F42%2Bok".to_string(),
        format!("j={}", serde_json::to_string(SECRET).unwrap()),
    ];
    // Inside longer base64, at each alignment.
    for prefix in ["", "a", "ab", "abc"] {
        cases.push(STANDARD.encode(format!("{prefix}{SECRET}!!")));
    }
    for c in cases {
        let m = f.mask(&c);
        assert!(leaks(&m).is_empty(), "{c} -> {m}");
        assert!(m.contains("[V-1.password]"), "{c} -> {m}");
    }
    // Unrelated text is left as it is.
    assert_eq!(f.mask("Alexandre signed in"), "Alexandre signed in");
    // A view reset keeps the masks.
    f.reset();
    assert!(!f.is_empty());
    f.masks().clear();
    assert!(f.is_empty());
}

/// Each percent-encoder a page may use writes `~ * ! ' ( )` its own way;
/// every one of them, in both hex cases, is masked.
#[test]
fn masks_cover_every_percent_encoder() {
    const ODD: &str = "a~b*c!d'e(f)g h/i";
    let f = Filled::default();
    f.remember("[V-1.password]", ODD);
    let forms = [
        // RFC 3986.
        "a~b%2Ac%21d%27e%28f%29g%20h%2Fi",
        // encodeURIComponent.
        "a~b*c!d'e(f)g%20h%2Fi",
        // encodeURI.
        "a~b*c!d'e(f)g%20h/i",
        // application/x-www-form-urlencoded (WHATWG).
        "a%7Eb*c%21d%27e%28f%29g+h%2Fi",
    ];
    // The same, with lowercase hex.
    let lower = |form: &str| {
        let mut out = String::new();
        let mut rest = form;
        while let Some(i) = rest.find('%') {
            out.push_str(&rest[..i]);
            out.push_str(&rest[i..i + 3].to_lowercase());
            rest = &rest[i + 3..];
        }
        out + rest
    };
    for form in forms {
        for c in [form.to_string(), lower(form)] {
            let m = f.mask(&format!("q={c}&x=1"));
            assert_eq!(m, "q=[V-1.password]&x=1", "{c}");
        }
    }
}

/// Every operation, so the test below covers a new one: this match has no
/// wildcard, and a new request does not compile until it is listed.
fn every_operation() -> Vec<Request> {
    let all = vec![
        fill_req("e5", "V-1", FillField::Password),
        fill_req("e7", "V-1", FillField::Totp),
        Request::Open(OpenArgs {
            go: Some(Go::Reload),
            ..Default::default()
        }),
        Request::Snapshot(SnapshotArgs::default()),
        Request::Read(ReadArgs::default()),
        Request::Click(ClickArgs {
            target: "e12".into(),
            double: None,
            browser: None,
        }),
        Request::Type(TypeArgs {
            target: "e2".into(),
            text: Some("Alexandre".into()),
            ..Default::default()
        }),
        Request::Screenshot(ScreenshotArgs::default()),
        Request::Console(ConsoleArgs::default()),
        Request::Network(NetworkArgs::default()),
        Request::Handoff(HandoffArgs {
            message: "Check the page, then press Done.".into(),
            browser: None,
        }),
        Request::VaultList(VaultListArgs::default()),
    ];
    for r in &all {
        match r {
            Request::Open(_)
            | Request::Snapshot(_)
            | Request::Read(_)
            | Request::Click(_)
            | Request::Type(_)
            | Request::Screenshot(_)
            | Request::Console(_)
            | Request::Network(_)
            | Request::Handoff(_)
            | Request::FillCredential(_)
            | Request::VaultList(_) => {}
        }
    }
    all
}

/// ADR 0018, 4 and 7: the pipe's replies are [`Reply`] lines and nothing
/// else; driven through the real server, after a fill, none of them holds
/// the value or an encoding of it, whatever the page does with it. The
/// outcome is a fieldless enum: it cannot carry one.
#[test]
fn no_reply_on_the_pipe_carries_a_filled_value() {
    use crate::server::{BrowserOf, Pages, Server};
    use crate::wire::{self, Conn, Hello, REPLY_MAX};
    use std::sync::Arc;

    struct OnePage(Arc<SignIn>);
    impl Pages for OnePage {
        type Host = SignIn;
        fn browsers(&self, _: &str) -> Vec<BrowserOf> {
            vec![BrowserOf {
                n: 1,
                opener: Some("launch:tok".into()),
            }]
        }
        fn host(&self, _: &str, _: u8) -> Option<Arc<SignIn>> {
            Some(self.0.clone())
        }
        fn open(&self, _: &str, _: &str, _: Option<&str>) -> Result<u8, String> {
            Ok(1)
        }
        fn page_of_launch(&self, _: &str) -> Option<String> {
            Some("T-42".into())
        }
        fn driver(&self, _: &str, _: u8, _: Option<&str>, _: bool) {}
        fn busy(&self, _: &str, _: u8, _: bool) {}
    }

    let page = Arc::new(SignIn::new("https://github.com/login"));
    let broker = Arc::new(Broker::new(Ok(Outcome::AllowedSession)));
    let server = Arc::new(Server::new(Arc::new(OnePage(page.clone()))).with_vault(broker.clone()));
    let key = [3u8; 32];
    let (cr, sw) = std::io::pipe().unwrap();
    let (sr, cw) = std::io::pipe().unwrap();
    let s = server.clone();
    let t = std::thread::spawn(move || s.serve(Conn::new(sr, sw), &key));
    let mut c = Conn::new(cr, cw);
    wire::client_handshake(
        &mut c,
        &key,
        &Hello {
            session: Some("T-42".into()),
            page: Some("T-42".into()),
            launch: Some("tok".into()),
            claude_session: Some("0b5e7c2a".into()),
        },
    )
    .unwrap();
    let mut kinds = std::collections::HashSet::new();
    for req in every_operation() {
        c.send(&req).unwrap();
        let line: Value = c.recv(REPLY_MAX).unwrap().unwrap();
        let raw = line.to_string();
        assert!(leaks(&raw).is_empty(), "{}: {raw}", req.name());
        assert!(!raw.contains("492039"), "{}: {raw}", req.name());
        // The reply's fields are exactly Reply's.
        for k in line.as_object().unwrap().keys() {
            assert!(
                ["ok", "text", "image", "outcome"].contains(&k.as_str()),
                "{k}"
            );
        }
        if let Some(o) = line.get("outcome") {
            assert!(o.is_string(), "{o}");
            kinds.insert(o.as_str().unwrap().to_string());
        }
        let reply: Reply = serde_json::from_value(line).unwrap();
        if req.name() == "fill_credential" {
            assert!(reply.ok, "{}", reply.text);
        }
    }
    // Values of the vault, and nothing else, take the way that wipes them.
    assert_eq!(*page.inserted.lock().unwrap(), [SECRET, "492039"]);
    assert!(broker.audited.lock().unwrap().is_empty());
    assert!(kinds.contains("allowed_session"));
    // Every outcome serialises to a bare word.
    for o in Outcome::ALL {
        let v = serde_json::to_value(o).unwrap();
        assert!(
            v.as_str()
                .unwrap()
                .chars()
                .all(|c| c.is_ascii_lowercase() || c == '_')
        );
    }
    // The session's id reached the broker through the handshake.
    assert_eq!(
        broker.asked.lock().unwrap()[0]
            .caller
            .claude_session
            .as_deref(),
        Some("0b5e7c2a")
    );
    assert_eq!(
        broker.asked.lock().unwrap()[0].caller.page.as_deref(),
        Some("T-42")
    );
    drop(c);
    t.join().unwrap().unwrap();
}

#[test]
fn a_long_masked_reply_is_cut_but_never_to_nothing() {
    let mut one = format!("ok {}", "[V-1.password]".repeat(20));
    crate::ops::cut_masked(&mut one, 100);
    assert!(
        one.starts_with("ok [V-1.password]") && one.len() <= 100,
        "{one}"
    );
    let mut lines = format!("ok\n{}", "[V-1.password]".repeat(20));
    crate::ops::cut_masked(&mut lines, 100);
    assert_eq!(lines, "ok");
    let mut short = "ok filled".to_string();
    crate::ops::cut_masked(&mut short, 100);
    assert_eq!(short, "ok filled");
}
