//! `fill_credential` (ADR 0018, 6): a vault value put into a field of the
//! agent browser by the app, never shown to the agent; and what keeps it
//! from coming back: the masks of filled values, the memory of filled
//! fields, and the screenshot rule.
//!
//! Masking is applied where page text enters (the accessibility tree, the
//! navigation history, console messages and request URLs as they arrive)
//! and again on every finished reply, so a value cut by a clip leaves no
//! prefix behind. The masks are the app's ([`app_masks`]): one set for
//! every agent-browser view, kept when a view is closed or created again,
//! for as long as the app runs. That covers every Claude Code session's
//! life, and more: another session may drive the view a value was filled
//! in, and a form sent with GET puts the value in the next document's URL.
//! Filled fields are the document's: the screenshot rule for them ends
//! with the document; the one for values shown anywhere does not.

use base64::Engine as _;
use base64::engine::general_purpose::{STANDARD, STANDARD_NO_PAD, URL_SAFE, URL_SAFE_NO_PAD};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::sync::{Arc, Mutex, MutexGuard, OnceLock};
use std::time::{Duration, Instant};
use zeroize::Zeroizing;

use acta_core::model::VaultEntryId;
use acta_core::vault::{SecretValue, VaultUse, site_matches};

use crate::args::{FillCredentialArgs, FillField, Outcome, Reply};
use crate::ops::{Activity, Host, backend, failed, focused_in, target};
use crate::policy::clip;
use crate::render::budget;
use crate::vault::{Caller, FillRequest, Given, VaultBroker, has_value, refusal_line, shared};

/// The most values the app masks. Never dropped while the app runs: once
/// full, `fill_credential` refuses until Acta is restarted.
pub const MASKS_MAX: usize = 64;
/// How long a one-time code stays masked once it is no longer valid: a
/// site takes a code a little late, and six digits masked for good would
/// hide ordinary numbers and fill the [`MASKS_MAX`] places.
pub const CODE_MASK_AFTER: Duration = Duration::from_secs(5 * 60);
/// The most codes masked at once, apart from the values.
const CODES_MAX: usize = 64;
/// Encodings shorter than this are not masked: they would hit ordinary
/// text everywhere and hide nothing a 2-character value could protect.
const NEEDLE_MIN: usize = 3;

/// One form of a filled value to look for, and the mask it belongs to.
struct Needle {
    text: Zeroizing<String>,
    mask: u64,
    /// How it is written in a reply.
    label: Arc<str>,
}

/// A filled value.
struct Mask {
    id: u64,
    /// How it is written in a reply (`[V-12.password]`).
    label: Arc<str>,
    /// The value, to tell a value filled again.
    value: Zeroizing<String>,
    /// A one-time code: when it stops being masked. `None` for a value,
    /// masked for the app's life.
    until: Option<Instant>,
}

#[derive(Default)]
struct MaskState {
    next: u64,
    masks: Vec<Mask>,
    /// Every form of every value, longest first across all masks, so a
    /// longer form is replaced before a shorter one it contains.
    needles: Vec<Needle>,
}

impl MaskState {
    /// Forgets the codes whose time is over.
    fn expire(&mut self, now: Instant) {
        let over = |m: &Mask| m.until.is_some_and(|u| u <= now);
        if !self.masks.iter().any(over) {
            return;
        }
        self.masks.retain(|m| !over(m));
        let masks = &self.masks;
        self.needles
            .retain(|n| masks.iter().any(|m| m.id == n.mask));
    }

    fn count(&self, codes: bool) -> usize {
        self.masks
            .iter()
            .filter(|m| m.until.is_some() == codes)
            .count()
    }
}

/// The filled values to mask, and their encodings. Every copy is wiped
/// when dropped.
#[derive(Default)]
pub struct Masks {
    state: Mutex<MaskState>,
}

/// The app's masks: one set for every agent-browser view of the process.
pub fn app_masks() -> Arc<Masks> {
    static APP: OnceLock<Arc<Masks>> = OnceLock::new();
    APP.get_or_init(|| Arc::new(Masks::default())).clone()
}

/// The chars of `enc` (base64 of `prefix` zero bytes then the value) that
/// depend on the value's bits only: what the value looks like inside a
/// longer base64 text, at that alignment.
fn base64_core(value: &[u8], prefix: usize) -> Zeroizing<String> {
    let mut bytes = Zeroizing::new(Vec::with_capacity(prefix + value.len()));
    bytes.resize(prefix, 0u8);
    bytes.extend_from_slice(value);
    let enc = Zeroizing::new(STANDARD_NO_PAD.encode(&*bytes));
    let start = (prefix * 8).div_ceil(6);
    let end = (bytes.len() * 8) / 6;
    Zeroizing::new(enc.get(start..end).unwrap_or("").to_string())
}

/// The bytes each percent-encoder leaves as they are, besides ASCII
/// letters and digits.
const KEEP_RFC3986: &[u8] = b"-._~";
const KEEP_URI_COMPONENT: &[u8] = b"-_.!~*'()";
const KEEP_URI: &[u8] = b"-_.!~*'();/?:@&=+$,#";
/// WHATWG `application/x-www-form-urlencoded`: a space is `+`.
const KEEP_FORM: &[u8] = b"*-._";

/// `value` as one percent-encoder writes it, in upper or lower hex.
fn percent(value: &[u8], keep: &[u8], space_plus: bool, upper: bool) -> Zeroizing<String> {
    use std::fmt::Write as _;
    let mut out = Zeroizing::new(String::with_capacity(value.len() * 3));
    for &c in value {
        if c.is_ascii_alphanumeric() || keep.contains(&c) {
            out.push(c as char);
        } else if c == b' ' && space_plus {
            out.push('+');
        } else if upper {
            let _ = write!(out, "%{c:02X}");
        } else {
            let _ = write!(out, "%{c:02x}");
        }
    }
    out
}

/// The value and its encodings: base64 (standard and URL-safe, padded or
/// not, and inside a longer base64 text at each alignment), hex, each
/// percent-encoder a page or a browser uses (RFC 3986, `encodeURI`,
/// `encodeURIComponent`, form encoding) in both hex cases, and JSON.
fn needles(value: &str) -> Vec<Zeroizing<String>> {
    use std::fmt::Write as _;
    let b = value.as_bytes();
    let z = Zeroizing::new;
    let mut out: Vec<Zeroizing<String>> = vec![z(value.to_string())];
    for engine in [&STANDARD, &STANDARD_NO_PAD, &URL_SAFE, &URL_SAFE_NO_PAD] {
        out.push(z(engine.encode(b)));
    }
    for prefix in 0..3 {
        let core = base64_core(b, prefix);
        out.push(z(core.replace('+', "-").replace('/', "_")));
        out.push(core);
    }
    let mut hex = z(String::with_capacity(b.len() * 2));
    let mut upper = z(String::with_capacity(b.len() * 2));
    for &c in b {
        let _ = write!(hex, "{c:02x}");
        let _ = write!(upper, "{c:02X}");
    }
    out.extend([hex, upper]);
    for (keep, plus) in [
        (KEEP_RFC3986, false),
        (KEEP_URI_COMPONENT, false),
        (KEEP_URI, false),
        (KEEP_FORM, true),
    ] {
        out.push(percent(b, keep, plus, true));
        out.push(percent(b, keep, plus, false));
    }
    if let Ok(j) = serde_json::to_string(value).map(z) {
        out.push(z(j[1..j.len() - 1].to_string()));
    }
    out.retain(|n| n.len() >= NEEDLE_MIN);
    out.sort_by(|a, b| a.as_str().cmp(b.as_str()));
    out.dedup_by(|a, b| a.as_str() == b.as_str());
    out
}

impl Masks {
    /// The masks as they are now: codes whose time is over are gone.
    fn lock(&self) -> MutexGuard<'_, MaskState> {
        let mut s = self.state.lock().unwrap_or_else(|p| p.into_inner());
        s.expire(Instant::now());
        s
    }

    /// Masks `value` from now on, written as `label` (`[V-12.password]`).
    /// The same value under the same label is kept once. `false` when
    /// [`MASKS_MAX`] values are masked already: nothing is dropped.
    pub fn remember(&self, label: &str, value: &str) -> bool {
        self.keep(label, value, None)
    }

    /// Masks a one-time code valid for `valid` more, until
    /// [`CODE_MASK_AFTER`] after that. Codes take none of the
    /// [`MASKS_MAX`] places.
    pub fn remember_code(&self, label: &str, value: &str, valid: Duration) -> bool {
        self.keep(label, value, Some(Instant::now() + valid + CODE_MASK_AFTER))
    }

    fn keep(&self, label: &str, value: &str, until: Option<Instant>) -> bool {
        let mut s = self.lock();
        if let Some(known) = s
            .masks
            .iter_mut()
            .find(|m| &*m.label == label && m.value.as_str() == value)
        {
            // The longer of the two lives; a value's never ends.
            known.until = match (known.until, until) {
                (Some(a), Some(b)) => Some(a.max(b)),
                _ => None,
            };
            return true;
        }
        let max = if until.is_some() {
            CODES_MAX
        } else {
            MASKS_MAX
        };
        if s.count(until.is_some()) >= max {
            return false;
        }
        let id = s.next;
        s.next += 1;
        let label: Arc<str> = label.into();
        s.masks.push(Mask {
            id,
            label: label.clone(),
            value: Zeroizing::new(value.to_string()),
            until,
        });
        for text in needles(value) {
            s.needles.push(Needle {
                text,
                mask: id,
                label: label.clone(),
            });
        }
        s.needles.sort_by(|a, b| {
            b.text
                .len()
                .cmp(&a.text.len())
                .then_with(|| a.text.as_str().cmp(b.text.as_str()))
        });
        true
    }

    /// Whether no more values can be masked.
    pub fn full(&self) -> bool {
        self.lock().count(false) >= MASKS_MAX
    }

    pub fn is_empty(&self) -> bool {
        self.lock().masks.is_empty()
    }

    /// `text` with every remembered value and its encodings replaced,
    /// longest form first across all values.
    pub fn mask(&self, text: &str) -> String {
        let s = self.lock();
        let mut out = text.to_string();
        for n in &s.needles {
            if out.contains(n.text.as_str()) {
                out = out.replace(n.text.as_str(), &n.label);
            }
        }
        out
    }

    /// Whether masked `text` shows one of the values (holds a label).
    pub fn shows_a_value(&self, text: &str) -> bool {
        self.lock().masks.iter().any(|m| text.contains(&*m.label))
    }

    /// Forgets every value (tests; the app keeps its masks).
    #[cfg(test)]
    pub fn clear(&self) {
        *self.lock() = MaskState::default();
    }
}

#[derive(Default)]
struct Fields {
    /// The document the fields below were filled in (its main frame's
    /// loader id).
    document: Option<String>,
    /// Fields of that document that received a secret value, by backend
    /// node id.
    nodes: Vec<i64>,
}

/// The fills of one browser view (kept in its [`crate::events::Events`]):
/// the app's masks, and the fields of the view's document that hold a
/// value.
#[derive(Default)]
pub struct Filled {
    masks: Arc<Masks>,
    fields: Mutex<Fields>,
}

impl Filled {
    /// A view's fills over `masks` (the app's: [`app_masks`]).
    pub fn with_masks(masks: Arc<Masks>) -> Filled {
        Filled {
            masks,
            fields: Mutex::default(),
        }
    }

    fn lock(&self) -> MutexGuard<'_, Fields> {
        self.fields.lock().unwrap_or_else(|p| p.into_inner())
    }

    pub fn masks(&self) -> &Masks {
        &self.masks
    }

    /// Forgets the filled fields (the view was closed or created again).
    /// The masks stay.
    pub fn reset(&self) {
        *self.lock() = Fields::default();
    }

    /// Masks `value` from now on; `false` when no more can be masked.
    pub fn remember(&self, label: &str, value: &str) -> bool {
        self.masks.remember(label, value)
    }

    /// Masks a one-time code valid for `valid` more, and a while after.
    pub fn remember_code(&self, label: &str, value: &str, valid: Duration) -> bool {
        self.masks.remember_code(label, value, valid)
    }

    /// A field of `document` received a secret value.
    pub fn field(&self, document: &str, node: i64) {
        let mut s = self.lock();
        if s.document.as_deref() != Some(document) {
            s.document = Some(document.to_string());
            s.nodes.clear();
        }
        if !s.nodes.contains(&node) {
            s.nodes.push(node);
        }
    }

    /// The filled fields of `document` (none once another document loaded).
    pub fn fields(&self, document: &str) -> Vec<i64> {
        let mut s = self.lock();
        if s.document.as_deref() != Some(document) {
            s.document = None;
            s.nodes.clear();
        }
        s.nodes.clone()
    }

    pub fn is_empty(&self) -> bool {
        self.masks.is_empty()
    }

    /// `text` with every remembered value and its encodings replaced.
    pub fn mask(&self, text: &str) -> String {
        self.masks.mask(text)
    }

    /// Every string in `v`, masked.
    pub fn mask_json(&self, v: &mut Value) {
        if self.is_empty() {
            return;
        }
        match v {
            Value::String(s) => {
                let masked = self.mask(s);
                if masked != *s {
                    *s = masked;
                }
            }
            Value::Array(a) => a.iter_mut().for_each(|x| self.mask_json(x)),
            Value::Object(o) => o.values_mut().for_each(|x| self.mask_json(x)),
            _ => {}
        }
    }
}

/// A frame of the page: its loader id (the document) and its origin.
#[derive(Clone, Debug, PartialEq, Eq)]
struct Frame {
    document: String,
    origin: String,
}

/// Where a field is: the top-level document and origin, and the field's
/// own frame (the same as the top for a field of the main frame).
#[derive(Clone, Debug, PartialEq, Eq)]
struct Place {
    top: Frame,
    frame_id: Option<String>,
    frame: Frame,
}

fn frame_of(f: &Value) -> Frame {
    let url = f["url"].as_str().unwrap_or("");
    let origin = f["securityOrigin"]
        .as_str()
        .filter(|o| o.starts_with("http://") || o.starts_with("https://"))
        .unwrap_or(url);
    Frame {
        document: f["loaderId"].as_str().unwrap_or("").to_string(),
        origin: origin.to_string(),
    }
}

fn frames(host: &dyn Host) -> Result<(String, HashMap<String, Frame>), String> {
    fn walk(t: &Value, out: &mut HashMap<String, Frame>) {
        if let Some(id) = t["frame"]["id"].as_str() {
            out.insert(id.to_string(), frame_of(&t["frame"]));
        }
        for c in t["childFrames"].as_array().into_iter().flatten() {
            walk(c, out);
        }
    }
    let tree = host.cdp("Page.getFrameTree", json!({}))?;
    let main = tree["frameTree"]["frame"]["id"]
        .as_str()
        .ok_or("no main frame")?
        .to_string();
    let mut all = HashMap::new();
    walk(&tree["frameTree"], &mut all);
    Ok((main, all))
}

/// The current document: the main frame's loader id.
pub fn document(host: &dyn Host) -> Option<String> {
    let tree = host.cdp("Page.getFrameTree", json!({})).ok()?;
    tree["frameTree"]["frame"]["loaderId"]
        .as_str()
        .filter(|l| !l.is_empty())
        .map(str::to_string)
}

/// Where the field `b` is, or why that cannot be told (fail closed).
fn place(host: &dyn Host, rf: &str, b: i64) -> Result<Place, Reply> {
    let (main, all) = frames(host).map_err(|e| failed("fill_credential", None, &e))?;
    let top = all
        .get(&main)
        .cloned()
        .ok_or_else(|| Reply::err("fill_credential failed: no main frame"))?;
    // The field's frame, from its accessibility node; else it must be in
    // the main frame's tree.
    let partial = host.cdp(
        "Accessibility.getPartialAXTree",
        json!({ "backendNodeId": b, "fetchRelatives": false }),
    );
    let frame_id = partial
        .ok()
        .and_then(|t| {
            t["nodes"].as_array().and_then(|ns| {
                ns.iter()
                    .find(|n| n["backendDOMNodeId"].as_i64() == Some(b))
                    .and_then(|n| n["frameId"].as_str().map(str::to_string))
            })
        })
        .or_else(|| {
            let full = host.cdp("Accessibility.getFullAXTree", json!({})).ok()?;
            full["nodes"]
                .as_array()?
                .iter()
                .any(|n| n["backendDOMNodeId"].as_i64() == Some(b))
                .then(|| main.clone())
        });
    let Some(frame_id) = frame_id else {
        return Err(Reply::err(format!(
            "refused: cannot tell which frame {rf} is in; take a new snapshot or call handoff"
        )));
    };
    let frame = all.get(&frame_id).cloned().ok_or_else(|| {
        Reply::err(format!(
            "refused: cannot tell which frame {rf} is in; take a new snapshot or call handoff"
        ))
    })?;
    Ok(Place {
        top,
        frame_id: (frame_id != main).then_some(frame_id),
        frame,
    })
}

/// Text inputs a value may go into.
const FILLABLE: &[&str] = &[
    "", "text", "email", "password", "tel", "number", "search", "url",
];

/// An `<input>` as the page describes it: `type`, `autocomplete` and
/// `inputmode`, lowercased.
#[derive(Clone, Debug, PartialEq, Eq)]
struct Input {
    kind: String,
    autocomplete: String,
    inputmode: String,
}

impl Input {
    /// The type as the approval bar shows it (`text` when none is set).
    fn kind_name(&self) -> &str {
        if self.kind.is_empty() {
            "text"
        } else {
            &self.kind
        }
    }

    /// Whether a value of `field` may go into it (ADR 0018, 6): a password
    /// only into a password field; a one-time code only into a field made
    /// for one (`autocomplete=one-time-code`, `inputmode=numeric`, or a
    /// text, tel or number field), never a search, URL or email field; a
    /// username into any text field.
    fn takes(&self, field: FillField) -> bool {
        if !FILLABLE.contains(&self.kind.as_str()) {
            return false;
        }
        match field {
            FillField::Username => true,
            FillField::Password => self.kind == "password",
            FillField::Totp => {
                !matches!(self.kind.as_str(), "search" | "url" | "email")
                    && (self
                        .autocomplete
                        .split_ascii_whitespace()
                        .any(|t| t == "one-time-code")
                        || self.inputmode == "numeric"
                        || matches!(self.kind.as_str(), "" | "text" | "tel" | "number"))
            }
        }
    }
}

/// The `<input>` with backend node `b`; `None` for any other element.
fn input(host: &dyn Host, b: i64) -> Result<Option<Input>, String> {
    let d = host.cdp("DOM.describeNode", json!({ "backendNodeId": b }))?;
    if !d["node"]["nodeName"]
        .as_str()
        .unwrap_or("")
        .eq_ignore_ascii_case("input")
    {
        return Ok(None);
    }
    let attrs: Vec<&str> = d["node"]["attributes"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .collect();
    let attr = |name: &str| {
        attrs
            .chunks(2)
            .find(|p| p[0].eq_ignore_ascii_case(name))
            .and_then(|p| p.get(1))
            .map(|t| t.trim().to_ascii_lowercase())
            .unwrap_or_default()
    };
    Ok(Some(Input {
        kind: attr("type"),
        autocomplete: attr("autocomplete"),
        inputmode: attr("inputmode"),
    }))
}

/// The field's accessible name as the page gives it, at most 60 chars.
fn field_name(host: &dyn Host, b: i64) -> String {
    host.cdp(
        "Accessibility.getPartialAXTree",
        json!({ "backendNodeId": b, "fetchRelatives": false }),
    )
    .ok()
    .and_then(|t| {
        t["nodes"].as_array().and_then(|ns| {
            ns.iter()
                .find(|n| n["backendDOMNodeId"].as_i64() == Some(b))
                .and_then(|n| n["name"]["value"].as_str())
                .map(|name| crate::render::one_line(name, 60))
        })
    })
    .unwrap_or_default()
}

/// The parameters of `Input.insertText` for a value, in one buffer wiped
/// when dropped: large enough from the start, so no smaller copy is left
/// behind by a growth.
pub fn insert_text_params(value: &SecretValue) -> Zeroizing<String> {
    let text = value.expose();
    let mut out = Zeroizing::new(String::with_capacity(text.len() * 6 + 16));
    out.push_str("{\"text\":\"");
    for c in text.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            c if (c as u32) < 0x20 => {
                const HEX: &[u8; 16] = b"0123456789abcdef";
                out.push_str("\\u00");
                out.push(HEX[(c as usize) >> 4] as char);
                out.push(HEX[(c as usize) & 15] as char);
            }
            c => out.push(c),
        }
    }
    out.push_str("\"}");
    out
}

/// The length of the field's value, from the accessibility tree: no
/// script runs in the page for it, so a page that replaces the field's
/// `value` property neither sees the read nor answers it. Chromium shows a
/// password as one dot a character. `None` when it cannot be read.
fn value_len(host: &dyn Host, b: i64) -> Option<usize> {
    let tree = host
        .cdp(
            "Accessibility.getPartialAXTree",
            json!({ "backendNodeId": b, "fetchRelatives": false }),
        )
        .ok()?;
    let node = tree["nodes"]
        .as_array()?
        .iter()
        .find(|n| n["backendDOMNodeId"].as_i64() == Some(b))?;
    // An empty field has no value in the tree.
    match &node["value"]["value"] {
        Value::Null => Some(0),
        Value::String(s) => Some(s.chars().count()),
        // A number field's value.
        v => Some(v.to_string().chars().count()),
    }
}

/// Whether the field's value grew after the fill. The tree may be a frame
/// behind the page: a few looks before saying no.
fn grew(host: &dyn Host, b: i64, before: Option<usize>) -> bool {
    let Some(before) = before else { return false };
    for look in 0..GREW_LOOKS {
        if look > 0 {
            std::thread::sleep(GREW_EVERY);
        }
        match value_len(host, b) {
            Some(now) if now > before => return true,
            Some(_) => {}
            None => return false,
        }
    }
    false
}

const GREW_LOOKS: u32 = 4;
const GREW_EVERY: Duration = Duration::from_millis(50);

/// `fill_credential`: checks the entry, the field and the page's sites,
/// asks the broker for the value (the person's approval), checks the page
/// again, then focuses the field, inserts the value like `type` and
/// confirms the field took it. Every refusal after a shared entry is
/// named goes to the broker's audit.
pub fn fill(
    host: &dyn Host,
    broker: &dyn VaultBroker,
    caller: &Caller,
    browser: u8,
    a: &FillCredentialArgs,
) -> Reply {
    let rf = a.target.trim();
    let b = match backend(rf) {
        Ok(b) => b,
        Err(e) => return Reply::err(e),
    };
    let Some(id) = VaultEntryId::parse(&a.entry).filter(|_| a.entry.trim().len() <= 24) else {
        return Reply::err(format!(
            "bad entry {}: use a V-n id from vault_list",
            clip(a.entry.trim(), 24)
        ));
    };
    let name = id.to_string();
    let field = a.field;
    let entries = match broker.entries(caller) {
        Ok(e) => e,
        Err(why) => return Reply::err(clip(&why, budget::ERROR)),
    };
    let Some(entry) = shared(entries, id) else {
        return Reply::err(refusal_line(Outcome::NotFound, &name, field))
            .with_outcome(Outcome::NotFound);
    };
    let mut req = FillRequest {
        caller: caller.clone(),
        entry: id,
        field,
        browser,
        origin: String::new(),
        document: String::new(),
        field_name: field_name(host, b),
        input_type: String::new(),
    };
    let refuse = |req: &FillRequest, o: Outcome, line: String| {
        broker.audit(req, o);
        Reply::err(line).with_outcome(o)
    };
    let standard = |o: Outcome| refusal_line(o, &name, field);
    if !entry.allows(VaultUse::SignIn) {
        return refuse(&req, Outcome::NotAllowed, standard(Outcome::NotAllowed));
    }
    if !has_value(&entry, field) {
        return refuse(&req, Outcome::NoValue, standard(Outcome::NoValue));
    }
    let masks = host.events().filled();
    if field.secret() && masks.masks().full() {
        return refuse(
            &req,
            Outcome::Failed,
            format!(
                "refused: Acta hides {MASKS_MAX} filled values already; ask the user to restart Acta, then call again"
            ),
        );
    }
    let wrong_field = |i: Option<&Input>| match (i, field) {
        (Some(i), FillField::Password) if FILLABLE.contains(&i.kind.as_str()) => format!(
            "refused: {rf} is a field of type {}; a password goes only into a password field",
            i.kind_name()
        ),
        (Some(i), FillField::Totp) if FILLABLE.contains(&i.kind.as_str()) => format!(
            "refused: {rf} is a field of type {}; a one-time code goes only into a code field (text, number or tel)",
            i.kind_name()
        ),
        _ => format!("refused: {rf} is not a text or password field; take a new snapshot"),
    };
    let first = match input(host, b) {
        Ok(Some(i)) if i.takes(field) => i,
        Ok(i) => return refuse(&req, Outcome::WrongField, wrong_field(i.as_ref())),
        Err(e) => {
            let r = failed("fill_credential", Some(rf), &e);
            return refuse(&req, Outcome::Failed, r.text);
        }
    };
    req.input_type = first.kind_name().to_string();
    let before = match place(host, rf, b) {
        Ok(p) => p,
        Err(r) => return refuse(&req, Outcome::Failed, r.text),
    };
    req.origin = before.top.origin.clone();
    req.document = before.top.document.clone();
    let on_site = |o: &str| entry.sites.iter().any(|s| site_matches(s, o));
    let off_site = if !on_site(&before.top.origin) {
        Some(format!("the page {}", clip(&before.top.origin, 80)))
    } else if !on_site(&before.frame.origin) {
        Some(format!("{rf}'s frame {}", clip(&before.frame.origin, 80)))
    } else {
        None
    };
    if let Some(what) = off_site {
        return refuse(
            &req,
            Outcome::WrongSite,
            format!(
                "refused: {what} is not one of {name}'s sites (vault_list shows them); open one, or call handoff"
            ),
        );
    }
    let Given {
        value,
        outcome,
        valid,
    } = match broker.value(&req) {
        Ok(given) => given,
        // The broker decided and recorded it.
        Err(o) => return Reply::err(standard(o)).with_outcome(o),
    };
    if host.stopped() {
        broker.audit(&req, Outcome::Cancelled);
        return Reply::err(crate::ops::STOPPED).with_outcome(Outcome::Cancelled);
    }
    // The wait can take 2 minutes: the page and the field must be the
    // ones approved.
    let same_place = matches!(place(host, rf, b), Ok(now) if now == before);
    let same_field = matches!(input(host, b), Ok(Some(i)) if i == first);
    if !same_place || !same_field {
        return refuse(&req, Outcome::PageChanged, standard(Outcome::PageChanged));
    }
    // Before the value reaches the page: whatever the page does with it
    // from now on is masked.
    let label = format!("[{name}.{}]", field.name());
    let masked = match (field.secret(), valid) {
        (false, _) => true,
        (true, Some(valid)) => masks.remember_code(&label, value.expose(), valid),
        (true, None) => masks.remember(&label, value.expose()),
    };
    if !masked {
        return refuse(
            &req,
            Outcome::Failed,
            format!(
                "refused: Acta hides {MASKS_MAX} filled values already; ask the user to restart Acta, then call again"
            ),
        );
    }
    host.highlight(b);
    host.activity(Activity::Filled(format!(
        "{} · {name} {}",
        target(host, rf, b),
        field.name()
    )));
    if let Err(e) = host.cdp("DOM.focus", json!({ "backendNodeId": b })) {
        let r = failed("fill_credential", Some(rf), &e);
        return refuse(&req, Outcome::Failed, r.text);
    }
    // What receives the value is checked again, in the field's frame:
    // nothing is filled when it cannot be confirmed.
    let has_keys =
        || matches!(focused_in(host, before.frame_id.as_deref()), Some((f, _)) if f == b);
    let same_doc = || document(host).as_deref() == Some(before.top.document.as_str());
    if !has_keys() {
        return refuse(
            &req,
            Outcome::PageChanged,
            format!(
                "refused: cannot confirm that {rf} has the keyboard; take a new snapshot or call handoff (nothing was filled)"
            ),
        );
    }
    if !same_doc() {
        return refuse(&req, Outcome::PageChanged, standard(Outcome::PageChanged));
    }
    let len_before = value_len(host, b);
    if let Err(e) = host.insert_secret(&value) {
        drop(value);
        let r = failed("fill_credential", Some(rf), &e);
        return refuse(&req, Outcome::Failed, r.text);
    }
    drop(value);
    if field.secret() {
        masks.field(&before.top.document, b);
    }
    // A code form often submits itself on the last digit, or passes the
    // keyboard on to the next box: a new document, the field gone or the
    // keyboard elsewhere is then the form at work. The field had the
    // keyboard in the approved document when the code was typed.
    if field == FillField::Totp && (!same_doc() || matches!(input(host, b), Err(_) | Ok(None))) {
        return Reply::ok(format!(
            "ok filled the totp of {name} into {rf}; the page moved on by itself, take a new snapshot"
        ))
        .with_outcome(outcome);
    }
    // The field took it: it still has the keyboard, in the same document,
    // and its value grew. Else the text went somewhere else.
    let kept_keys = has_keys() || field == FillField::Totp;
    if !(kept_keys && same_doc() && grew(host, b, len_before)) {
        // The form may have submitted itself between the looks above.
        if field == FillField::Totp && !same_doc() {
            return Reply::ok(format!(
                "ok filled the totp of {name} into {rf}; the page moved on by itself, take a new snapshot"
            ))
            .with_outcome(outcome);
        }
        return refuse(&req, Outcome::Unconfirmed, standard(Outcome::Unconfirmed));
    }
    Reply::ok(format!(
        "ok filled the {} of {name} into {rf}",
        field.name()
    ))
    .with_outcome(outcome)
}

/// Why a screenshot is refused now: a field of this document holds a
/// secret value and is not a password field (a "show password" toggle
/// made it readable), or the page shows a filled value anywhere (its
/// masked accessibility tree holds a mask). Fails closed when that cannot
/// be told.
pub fn screenshot_refusal(host: &dyn Host) -> Option<String> {
    let filled = host.events().filled();
    if filled.is_empty() {
        // Nothing filled ever: nothing to protect.
        return None;
    }
    let unknown = || {
        Some("refused: cannot tell whether the page shows a value filled from the vault; take a snapshot instead".to_string())
    };
    let Some(doc) = document(host) else {
        return unknown();
    };
    for node in filled.fields(&doc) {
        match input(host, node) {
            // Gone from the page: nothing to show.
            Err(_) => {}
            Ok(Some(i)) if i.kind == "password" => {}
            Ok(_) => {
                return Some(format!(
                    "refused: e{node} holds a value filled from the vault and shows it; take a snapshot instead"
                ));
            }
        }
    }
    let Ok(mut tree) = host.cdp("Accessibility.getFullAXTree", json!({})) else {
        return unknown();
    };
    filled.mask_json(&mut tree);
    if filled.masks().shows_a_value(&tree.to_string()) {
        return Some(
            "refused: the page shows a value filled from the vault; take a snapshot instead"
                .to_string(),
        );
    }
    None
}

#[cfg(test)]
#[path = "fill_tests.rs"]
mod tests;
