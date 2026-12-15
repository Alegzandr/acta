//! `fill_credential` (ADR 0018, 6): a vault value put into a field of the
//! agent browser by the app, never shown to the agent; and what keeps it
//! from coming back: the memory of filled fields and values, the masking
//! of every reply, and the screenshot rule.
//!
//! Masking is applied where page text enters (the accessibility tree, the
//! navigation history, console messages and request URLs as they arrive)
//! and again on every finished reply, so a value cut by a clip leaves no
//! prefix behind. Values are masked for the life of the browser view, not
//! only of the document they were filled in: a form sent with GET puts
//! the password in the next document's URL. Filled fields are the
//! document's: the screenshot rule ends with the document.

use base64::Engine as _;
use base64::engine::general_purpose::{STANDARD, STANDARD_NO_PAD, URL_SAFE, URL_SAFE_NO_PAD};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::sync::{Mutex, MutexGuard};
use zeroize::Zeroizing;

use acta_core::model::VaultEntryId;
use acta_core::vault::site_matches;

use crate::args::{FillCredentialArgs, FillField, Outcome, Reply};
use crate::ops::{Activity, Host, backend, failed, focused_in, target};
use crate::policy::clip;
use crate::render::budget;
use crate::vault::{Caller, FillRequest, VaultBroker, has_value, refusal_line, shared};

/// Values kept for masking, oldest dropped first.
const MASKS_MAX: usize = 16;
/// Encodings shorter than this are not masked: they would hit ordinary
/// text everywhere and hide nothing a 2-character value could protect.
const NEEDLE_MIN: usize = 3;

/// One filled value: how it is written in a reply, and the forms of it to
/// look for (the value, its base64, hex, URL and JSON encodings).
struct Mask {
    label: String,
    /// Longest first, so a longer encoding is replaced before a value it
    /// contains.
    needles: Vec<Zeroizing<String>>,
}

#[derive(Default)]
struct State {
    masks: Vec<Mask>,
    /// The document the fields below were filled in (its main frame's
    /// loader id).
    document: Option<String>,
    /// Fields of that document that received a secret value, by backend
    /// node id.
    nodes: Vec<i64>,
}

/// The memory of fills of one browser view (kept in its [`crate::events::Events`],
/// forgotten with it).
#[derive(Default)]
pub struct Filled {
    state: Mutex<State>,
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

/// The value and its encodings. Every copy is wiped when dropped; buffers
/// are sized up front so none is left behind by a reallocation.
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
    let mut pct = z(String::with_capacity(b.len() * 3));
    let mut lower = z(String::with_capacity(b.len() * 3));
    let mut form = z(String::with_capacity(b.len() * 3));
    for &c in b {
        let _ = write!(hex, "{c:02x}");
        let _ = write!(upper, "{c:02X}");
        if c.is_ascii_alphanumeric() || b"-._~".contains(&c) {
            pct.push(c as char);
            lower.push(c as char);
            form.push(c as char);
        } else {
            let _ = write!(pct, "%{c:02X}");
            let _ = write!(lower, "%{c:02x}");
            if c == b' ' {
                form.push('+');
            } else {
                let _ = write!(form, "%{c:02X}");
            }
        }
    }
    out.extend([hex, upper, pct, lower, form]);
    if let Ok(j) = serde_json::to_string(value).map(z) {
        out.push(z(j[1..j.len() - 1].to_string()));
    }
    out.retain(|n| n.len() >= NEEDLE_MIN);
    out.sort_by(|a, b| {
        b.len()
            .cmp(&a.len())
            .then_with(|| a.as_str().cmp(b.as_str()))
    });
    out.dedup_by(|a, b| a.as_str() == b.as_str());
    out
}

impl Filled {
    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(|p| p.into_inner())
    }

    /// Forgets everything (the view was closed or created again).
    pub fn reset(&self) {
        *self.lock() = State::default();
    }

    /// Masks `value` from now on, written as `label` (`[V-12.password]`).
    pub fn remember(&self, label: String, value: &str) {
        let mut s = self.lock();
        s.masks.push(Mask {
            label,
            needles: needles(value),
        });
        let over = s.masks.len().saturating_sub(MASKS_MAX);
        s.masks.drain(..over);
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
        self.lock().masks.is_empty()
    }

    /// `text` with every remembered value and its encodings replaced.
    pub fn mask(&self, text: &str) -> String {
        let s = self.lock();
        let mut out = text.to_string();
        for m in &s.masks {
            for n in &m.needles {
                if out.contains(n.as_str()) {
                    out = out.replace(n.as_str(), &m.label);
                }
            }
        }
        out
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

/// `type` of an input, lowercased; `None` for anything else.
fn input_type(host: &dyn Host, b: i64) -> Result<Option<String>, String> {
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
    let t = attrs
        .chunks(2)
        .find(|p| p[0].eq_ignore_ascii_case("type"))
        .and_then(|p| p.get(1))
        .map(|t| t.trim().to_ascii_lowercase())
        .unwrap_or_default();
    Ok(Some(t))
}

/// `fill_credential`: checks the entry, the field and the page's sites,
/// asks the broker for the value (the person's approval), checks the page
/// again, then focuses the field and inserts the value like `type`.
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
    if !entry.access.sign_in {
        return Reply::err(refusal_line(Outcome::NotAllowed, &name, field))
            .with_outcome(Outcome::NotAllowed);
    }
    if !has_value(&entry, field) {
        return Reply::err(format!(
            "{name} has no {} to fill; ask the user to add it in Acta, or call handoff",
            match field {
                FillField::Username => "username",
                FillField::Password => "password",
                FillField::Totp => "one-time code",
            }
        ));
    }
    match input_type(host, b) {
        Ok(Some(t)) if FILLABLE.contains(&t.as_str()) => {}
        Ok(_) => {
            return Reply::err(format!(
                "refused: {rf} is not a text or password field; take a new snapshot"
            ));
        }
        Err(e) => return failed("fill_credential", Some(rf), &e),
    }
    let before = match place(host, rf, b) {
        Ok(p) => p,
        Err(r) => return r,
    };
    let req = FillRequest {
        caller: caller.clone(),
        entry: id,
        field,
        browser,
        origin: before.top.origin.clone(),
        document: before.top.document.clone(),
    };
    let on_site = |o: &str| entry.sites.iter().any(|s| site_matches(s, o));
    if !on_site(&before.top.origin) || !on_site(&before.frame.origin) {
        broker.refused(&req, Outcome::WrongSite);
        return Reply::err(refusal_line(Outcome::WrongSite, &name, field))
            .with_outcome(Outcome::WrongSite);
    }
    let (value, outcome) = match broker.value(&req) {
        Ok(v) => v,
        Err(o) => return Reply::err(refusal_line(o, &name, field)).with_outcome(o),
    };
    if host.stopped() {
        return Reply::err(crate::ops::STOPPED);
    }
    // The wait can take 2 minutes: the page must be the one approved.
    let changed = || {
        Reply::err(
            "refused: the page changed while the user was asked; take a new snapshot and call again (nothing was filled)",
        )
        .with_outcome(outcome)
    };
    match place(host, rf, b) {
        Ok(now) if now == before => {}
        _ => return changed(),
    }
    if field.secret() {
        // Before the value reaches the page: whatever the page does with
        // it from now on is masked.
        host.events()
            .filled()
            .remember(format!("[{name}.{}]", field.name()), value.expose());
    }
    host.highlight(b);
    host.activity(Activity::Filled(format!(
        "{} · {name} {}",
        target(host, rf, b),
        field.name()
    )));
    if let Err(e) = host.cdp("DOM.focus", json!({ "backendNodeId": b })) {
        return failed("fill_credential", Some(rf), &e).with_outcome(outcome);
    }
    // What receives the value is checked again, in the field's frame:
    // nothing is filled when it cannot be confirmed.
    match focused_in(host, before.frame_id.as_deref()) {
        Some((f, _)) if f == b => {}
        _ => {
            return Reply::err(format!(
                "refused: cannot confirm that {rf} has the keyboard; take a new snapshot or call handoff (nothing was filled)"
            ))
            .with_outcome(outcome);
        }
    }
    if document(host).as_deref() != Some(before.top.document.as_str()) {
        return changed();
    }
    if let Err(e) = host.cdp("Input.insertText", json!({ "text": value.expose() })) {
        return failed("fill_credential", Some(rf), &e).with_outcome(outcome);
    }
    drop(value);
    if field.secret() {
        host.events().filled().field(&before.top.document, b);
    }
    Reply::ok(format!(
        "ok filled the {} of {name} into {rf}",
        field.name()
    ))
    .with_outcome(outcome)
}

/// Why a screenshot is refused now: a field of this document holds a
/// secret value and is not a password field (a "show password" toggle
/// made it readable). Fails closed when the document cannot be told.
pub fn screenshot_refusal(host: &dyn Host) -> Option<String> {
    let filled = host.events().filled();
    let Some(doc) = document(host) else {
        // Nothing filled ever: nothing to protect.
        return (!filled.is_empty()).then(|| {
            "refused: cannot tell whether a field filled from the vault shows its value; take a snapshot instead".to_string()
        });
    };
    for node in filled.fields(&doc) {
        match input_type(host, node) {
            // Gone from the page: nothing to show.
            Err(_) => {}
            Ok(Some(t)) if t == "password" => {}
            Ok(_) => {
                return Some(format!(
                    "refused: e{node} holds a value filled from the vault and shows it; take a snapshot instead"
                ));
            }
        }
    }
    None
}

#[cfg(test)]
#[path = "fill_tests.rs"]
mod tests;
