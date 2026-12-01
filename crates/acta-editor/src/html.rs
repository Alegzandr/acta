//! HTML-to-Markdown for paste (components-editor.md 5, Paste).
//!
//! Hostile input is the normal case: a web page decides what lands on the
//! clipboard. So: html5ever's tokenizer only (never a tree builder, never a
//! script, never a fetch), one flat loop over its tokens with explicit
//! stacks (no recursion), bounded input, nesting and output. Images are
//! dropped and reported; scripts, styles, forms and frames are dropped with
//! their content; only web and e-mail links stay links.

use std::collections::HashSet;

use html5ever::tendril::StrTendril;
use html5ever::tokenizer::states::RawKind;
use html5ever::tokenizer::{
    BufferQueue, TagKind, Token, TokenSink, TokenSinkResult, Tokenizer, TokenizerOpts,
};
use markdown::mdast::Node;

/// HTML over this many bytes pastes as plain text.
pub const MAX_HTML: usize = 1 << 20;
/// Open elements tracked; deeper start tags are ignored (their text stays).
const MAX_DEPTH: usize = 512;
/// Nested lists and quotes written; deeper ones flow into the last level.
/// Well under the guard's depth (`guard::MAX_DEPTH`, which counts two
/// columns of indent as a level), so the result is never refused as too
/// deep; wider markers than these levels allow fall back to plain text.
const MAX_NEST: usize = 8;
/// A conversion that grows past this pastes as plain text instead.
const MAX_OUTPUT: usize = 4 << 20;
/// Table Markdown written per paste. markdown-rs parses a text holding
/// tables in time quadratic in its size (16 KB: about 50 ms, 64 KB: over
/// 600 ms in a release build), and the backstop parses it: past this the
/// plain text is pasted instead.
const MAX_TABLE_BYTES: usize = 24 * 1024;
/// Columns of a table kept.
const MAX_COLUMNS: usize = 64;

/// The result of converting a clipboard's HTML.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Converted {
    /// Markdown to insert (LF line endings), and whether images were left out.
    Markdown { text: String, images_dropped: bool },
    /// All of the text is preformatted or monospaced (a code editor, a
    /// terminal): paste the plain text as is.
    Preformatted,
    /// Too large, or nothing came out: paste the plain text.
    Nothing,
}

/// Strips the Windows "HTML Format" header (`Version:0.9` ... up to the
/// first tag), if there is one.
pub fn strip_clipboard_header(html: &str) -> &str {
    if html.starts_with("Version:")
        && let Some(i) = html.find('<')
    {
        return &html[i..];
    }
    html
}

/// Markdown longer than this is not checked by the backstop's parse (its
/// cost grows with the text): the plain text is pasted instead.
const MAX_CHECKED: usize = 256 * 1024;

/// Converts a clipboard's HTML to Markdown.
pub fn html_to_markdown(html: &str) -> Converted {
    match convert(html) {
        Ok((text, images_dropped, links)) if checkable(&text) && inert(&text, &links) => {
            Converted::Markdown {
                text,
                images_dropped,
            }
        }
        Ok(_) => Converted::Nothing,
        Err(other) => other,
    }
}

/// Whether the backstop may parse `text` at a bounded cost: not too long,
/// and past a few kilobytes not mostly escapes (a page of punctuation,
/// built to be expensive to parse).
fn checkable(text: &str) -> bool {
    let escapes = text.bytes().filter(|&b| b == b'\\').count();
    text.len() <= MAX_CHECKED && (text.len() <= 16 * 1024 || escapes * 4 <= text.len())
}

/// The conversion before the backstop: the Markdown, whether images were
/// left out, and the addresses the links written must parse back to.
fn convert(html: &str) -> Result<(String, bool, HashSet<String>), Converted> {
    let html = strip_clipboard_header(html);
    if html.len() > MAX_HTML {
        return Err(Converted::Nothing);
    }
    // Line endings as HTML has them (a Windows clipboard holds CRLF).
    let html = html.replace("\r\n", "\n").replace('\r', "\n");
    let events = tokenize(&html);
    let mut c = Converter::default();
    for ev in events {
        c.event(ev);
        if c.failed || c.out.full {
            return Err(Converted::Nothing);
        }
    }
    c.finish();
    if c.failed || c.out.full {
        return Err(Converted::Nothing);
    }
    if c.other_chars == 0 && c.mono_chars > 0 {
        return Err(Converted::Preformatted);
    }
    let text = c.out.md.trim_end().to_string();
    if text.trim().is_empty() {
        return Err(Converted::Nothing);
    }
    let urls = c.links.iter().map(|l| l.url.clone()).collect();
    Ok((text, c.images_dropped, urls))
}

/// The backstop behind the escaping: the Markdown written is parsed (with
/// the guard) and refused, for the plain text instead, if it holds any
/// link other than the web and e-mail links the HTML's `<a>` asked for, or
/// any image, reference, definition, HTML other than `<br>`, or math.
fn inert(markdown: &str, links: &HashSet<String>) -> bool {
    let Some(root) = crate::guard::to_mdast(markdown) else {
        return false;
    };
    let mut ok = true;
    let mut stack = vec![&root];
    while let Some(node) = stack.pop() {
        ok = match node {
            Node::Link(l) => {
                let lower = l.url.to_ascii_lowercase();
                (lower.starts_with("https://")
                    || lower.starts_with("http://")
                    || lower.starts_with("mailto:"))
                    && links.contains(&l.url)
            }
            Node::Html(h) => {
                let tag = h.value.trim().to_ascii_lowercase();
                matches!(tag.as_str(), "<br>" | "<br/>" | "<br />")
            }
            Node::Image(_)
            | Node::ImageReference(_)
            | Node::LinkReference(_)
            | Node::Definition(_)
            | Node::FootnoteReference(_)
            | Node::FootnoteDefinition(_)
            | Node::Math(_)
            | Node::InlineMath(_) => false,
            _ => true,
        };
        if !ok {
            break;
        }
        if let Some(children) = node.children() {
            stack.extend(children.iter());
        }
    }
    crate::guard::drop_tree(root);
    ok
}

// ---------------------------------------------------------------- tokens

#[derive(Debug)]
enum Event {
    Start {
        name: String,
        attrs: Vec<(String, String)>,
        self_closing: bool,
    },
    End(String),
    Text(String),
    Comment(String),
}

#[derive(Default)]
struct Sink {
    events: Vec<Event>,
}

impl TokenSink for Sink {
    type Handle = ();

    fn process_token(&mut self, token: Token, _line: u64) -> TokenSinkResult<()> {
        match token {
            Token::TagToken(tag) => {
                let name = tag.name.to_string();
                match tag.kind {
                    TagKind::StartTag => {
                        let raw = (!tag.self_closing)
                            .then_some(match name.as_str() {
                                "script" => Some(TokenSinkResult::RawData(RawKind::ScriptData)),
                                "style" | "xmp" | "iframe" | "noembed" | "noframes"
                                | "noscript" => Some(TokenSinkResult::RawData(RawKind::Rawtext)),
                                "title" | "textarea" => {
                                    Some(TokenSinkResult::RawData(RawKind::Rcdata))
                                }
                                "plaintext" => Some(TokenSinkResult::Plaintext),
                                _ => None,
                            })
                            .flatten();
                        let attrs = tag
                            .attrs
                            .iter()
                            .map(|a| (a.name.local.to_string(), a.value.to_string()))
                            .collect();
                        self.events.push(Event::Start {
                            name,
                            attrs,
                            self_closing: tag.self_closing,
                        });
                        if let Some(raw) = raw {
                            return raw;
                        }
                    }
                    TagKind::EndTag => self.events.push(Event::End(name)),
                }
            }
            Token::CharacterTokens(t) => match self.events.last_mut() {
                Some(Event::Text(s)) => s.push_str(&t),
                _ => self.events.push(Event::Text(t.to_string())),
            },
            Token::CommentToken(c) => self.events.push(Event::Comment(c.to_string())),
            _ => {}
        }
        TokenSinkResult::Continue
    }
}

fn tokenize(html: &str) -> Vec<Event> {
    let mut tok = Tokenizer::new(Sink::default(), TokenizerOpts::default());
    let mut queue = BufferQueue::default();
    queue.push_back(StrTendril::from_slice(html));
    let _ = tok.feed(&mut queue);
    tok.end();
    std::mem::take(&mut tok.sink.events)
}

// ---------------------------------------------------------------- styles

/// The inline format of a run of text.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
struct Style {
    bold: bool,
    italic: bool,
    strike: bool,
    code: bool,
    /// Index into the converter's links.
    link: Option<usize>,
}

impl Style {
    fn common(a: Style, b: Style) -> Style {
        Style {
            bold: a.bold && b.bold,
            italic: a.italic && b.italic,
            strike: a.strike && b.strike,
            code: a.code && b.code,
            link: if a.link == b.link { a.link } else { None },
        }
    }
}

/// What an open element means for the content inside it.
#[derive(Clone, Debug, Default)]
struct State {
    style: Style,
    /// Dropped with its content.
    drop: bool,
    /// Inside `pre` (whitespace kept).
    pre: bool,
    /// Monospaced or preformatted (for the "all preformatted" rule).
    mono: bool,
    /// A Word list glyph (`mso-list:Ignore`).
    glyph: bool,
}

struct Frame {
    name: String,
    state: State,
    /// The lowest container this element opened, closed with it.
    owns: Option<u32>,
}

fn style_props(attrs: &[(String, String)]) -> Vec<(String, String)> {
    attr(attrs, "style")
        .map(|s| {
            s.split(';')
                .filter_map(|decl| {
                    let (k, v) = decl.split_once(':')?;
                    Some((k.trim().to_ascii_lowercase(), v.trim().to_ascii_lowercase()))
                })
                .collect()
        })
        .unwrap_or_default()
}

fn attr<'a>(attrs: &'a [(String, String)], name: &str) -> Option<&'a str> {
    attrs
        .iter()
        .find(|(k, _)| k == name)
        .map(|(_, v)| v.as_str())
}

fn has_class(attrs: &[(String, String)], class: &str) -> bool {
    attr(attrs, "class").is_some_and(|c| c.split_ascii_whitespace().any(|x| x == class))
}

const MONO_FONTS: [&str; 10] = [
    "monospace",
    "consolas",
    "courier",
    "menlo",
    "monaco",
    "jetbrains",
    "fira code",
    "source code",
    "cascadia",
    "sf mono",
];

/// The `language-x` or `lang-x` class of a code block.
fn language(attrs: &[(String, String)]) -> Option<String> {
    attr(attrs, "class")?
        .split_ascii_whitespace()
        .find_map(|c| {
            c.strip_prefix("language-")
                .or_else(|| c.strip_prefix("lang-"))
        })
        .filter(|l| {
            !l.is_empty()
                && l.len() <= 32
                && l.chars()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '-' | '#' | '.' | '_'))
        })
        .map(str::to_string)
}

const BLOCKS: [&str; 33] = [
    "p",
    "div",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "ul",
    "ol",
    "li",
    "blockquote",
    "pre",
    "table",
    "tr",
    "td",
    "th",
    "thead",
    "tbody",
    "tfoot",
    "hr",
    "section",
    "article",
    "header",
    "footer",
    "main",
    "nav",
    "aside",
    "figure",
    "figcaption",
    "dl",
    "dt",
    "dd",
];

const DROPPED: [&str; 19] = [
    "script",
    "style",
    "head",
    "title",
    "template",
    "iframe",
    "object",
    "embed",
    "noscript",
    "svg",
    "math",
    "canvas",
    "video",
    "audio",
    "select",
    "textarea",
    "button",
    "form",
    "plaintext",
];

const VOID: [&str; 14] = [
    "area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track",
    "wbr", "param",
];

// ---------------------------------------------------------------- output

#[derive(Debug)]
enum ContainerKind {
    Quote,
    List {
        ordered: bool,
        next: u64,
        /// The width of the last item's marker: a list nested straight in
        /// this one (Google Docs) is indented by it.
        width: usize,
        /// Made for a Word list paragraph.
        word: bool,
    },
    Item {
        first: String,
        rest: String,
        pending: bool,
    },
}

#[derive(Debug)]
struct Container {
    id: u32,
    kind: ContainerKind,
}

#[derive(Default)]
struct Out {
    md: String,
    containers: Vec<Container>,
    next_id: u32,
    /// The containers the last block was written in.
    last_path: Vec<u32>,
    /// The next block follows on the next line (list items).
    tight: bool,
    /// The kind and depth of a list that just ended after a block.
    just_closed: Option<(bool, usize)>,
    /// The output reached [`MAX_OUTPUT`]: the conversion is abandoned.
    full: bool,
}

impl Out {
    fn push_container(&mut self, kind: ContainerKind) -> u32 {
        self.next_id += 1;
        self.containers.push(Container {
            id: self.next_id,
            kind,
        });
        self.next_id
    }

    /// Closes containers down to and including `id`.
    fn pop_to(&mut self, id: u32) {
        if let Some(pos) = self.containers.iter().position(|c| c.id == id) {
            // A list that just ended with a block in it: a list of the same
            // kind starting right after continues it (Notion writes one
            // list per item).
            let list = self
                .containers
                .iter()
                .enumerate()
                .skip(pos)
                .find_map(|(i, c)| match c.kind {
                    ContainerKind::List { ordered, .. } => Some((ordered, i, c.id)),
                    _ => None,
                });
            if let Some((ordered, index, list_id)) = list
                && self.last_path.contains(&list_id)
            {
                self.just_closed = Some((ordered, index));
            }
            self.containers.truncate(pos);
            self.tight = false;
        }
    }

    fn nesting(&self) -> usize {
        self.containers
            .iter()
            .filter(|c| !matches!(c.kind, ContainerKind::Item { .. }))
            .count()
    }

    /// Writes one block's lines with the containers' prefixes.
    fn block(&mut self, lines: &[String]) {
        if lines.is_empty() {
            return;
        }
        if !self.md.is_empty() {
            self.md.push('\n');
            if !self.tight {
                let common = self
                    .containers
                    .iter()
                    .zip(&self.last_path)
                    .take_while(|(c, id)| c.id == **id)
                    .count();
                let mut sep = String::new();
                for c in &self.containers[..common] {
                    sep.push_str(match &c.kind {
                        ContainerKind::Quote => "> ",
                        ContainerKind::Item { rest, .. } => rest,
                        ContainerKind::List { .. } => "",
                    });
                }
                self.md.push_str(sep.trim_end());
                self.md.push('\n');
            }
        }
        for (i, line) in lines.iter().enumerate() {
            if i > 0 {
                self.md.push('\n');
            }
            let mut prefix = String::new();
            for c in &mut self.containers {
                match &mut c.kind {
                    ContainerKind::Quote => prefix.push_str("> "),
                    ContainerKind::Item {
                        first,
                        rest,
                        pending,
                    } => {
                        if *pending {
                            prefix.push_str(first);
                            *pending = false;
                        } else {
                            prefix.push_str(rest);
                        }
                    }
                    ContainerKind::List { .. } => {}
                }
            }
            // The budget is checked per line, so the output never grows
            // more than one line past it (prefixes repeat on every line).
            if self.md.len() + prefix.len() + line.len() > MAX_OUTPUT {
                self.full = true;
                return;
            }
            if line.is_empty() {
                self.md.push_str(prefix.trim_end());
            } else {
                self.md.push_str(&prefix);
                self.md.push_str(line);
            }
        }
        self.last_path = self.containers.iter().map(|c| c.id).collect();
        self.tight = false;
        self.just_closed = None;
    }
}

// ---------------------------------------------------------------- inline

#[derive(Clone, Debug)]
enum Inline {
    Text(String, Style),
    Break,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Mode {
    Paragraph,
    Heading,
    Cell,
}

/// Renders a paragraph's (or heading's, or cell's) inline content.
fn render_inline(items: &[Inline], links: &[LinkOut], mode: Mode) -> String {
    // Whitespace collapses as HTML does; a break is a token of its own.
    #[derive(Clone, Copy)]
    enum Tok {
        Ch(char, Style),
        Break,
    }
    let mut toks: Vec<Tok> = Vec::new();
    for item in items {
        match item {
            Inline::Break if mode == Mode::Heading => toks.push(Tok::Ch(' ', Style::default())),
            Inline::Break => {
                while matches!(toks.last(), Some(Tok::Ch(' ', _))) {
                    toks.pop();
                }
                // Breaks in a row make one.
                if !toks.is_empty() && !matches!(toks.last(), Some(Tok::Break)) {
                    toks.push(Tok::Break);
                }
            }
            Inline::Text(s, style) => {
                let mut style = *style;
                if mode == Mode::Heading {
                    // A heading is bold already.
                    style.bold = false;
                }
                let style = &style;
                for c in s.chars() {
                    let c = if c == '\u{a0}' { ' ' } else { c };
                    if c.is_whitespace() {
                        let after_space =
                            matches!(toks.last(), None | Some(Tok::Break) | Some(Tok::Ch(' ', _)));
                        if !after_space {
                            toks.push(Tok::Ch(' ', *style));
                        }
                    } else if !c.is_control() {
                        toks.push(Tok::Ch(c, *style));
                    }
                }
            }
        }
    }
    while matches!(toks.last(), Some(Tok::Ch(' ', _)) | Some(Tok::Break)) {
        toks.pop();
    }
    // A space takes the format both its neighbours share, so delimiters
    // never sit inside whitespace.
    for i in 0..toks.len() {
        if let Tok::Ch(' ', _) = toks[i] {
            let prev = toks[..i].iter().rev().find_map(|t| match t {
                Tok::Ch(c, s) if *c != ' ' => Some(*s),
                _ => None,
            });
            let next = toks[i + 1..].iter().find_map(|t| match t {
                Tok::Ch(c, s) if *c != ' ' => Some(*s),
                Tok::Break => Some(Style::default()),
                _ => None,
            });
            let s = match (prev, next) {
                (Some(a), Some(b)) => Style::common(a, b),
                _ => Style::default(),
            };
            toks[i] = Tok::Ch(' ', s);
        }
    }
    // A link whose text is its own address is written as an autolink,
    // `<https://…>`, so its text needs no escaping.
    let mut shown: std::collections::HashMap<usize, String> = Default::default();
    for t in &toks {
        if let Tok::Ch(c, Style { link: Some(l), .. }) = t {
            shown.entry(*l).or_default().push(*c);
        }
    }
    let auto: HashSet<usize> = shown
        .into_iter()
        .filter(|(l, text)| links[*l].autolinks(text))
        .map(|(l, _)| l)
        .collect();
    let mut last_auto: Option<usize> = None;
    // Runs of one style.
    let mut out = String::new();
    let mut open: Vec<&'static str> = Vec::new();
    let mut link: Option<usize> = None;
    let mut line_start = true;
    let close_all = |out: &mut String, open: &mut Vec<&'static str>, link: &mut Option<usize>| {
        while let Some(d) = open.pop() {
            out.push_str(d);
        }
        if let Some(l) = link.take() {
            out.push_str("](");
            out.push_str(&links[l].written);
            out.push(')');
        }
    };
    let mut i = 0;
    while i < toks.len() {
        match toks[i] {
            Tok::Break => {
                close_all(&mut out, &mut open, &mut link);
                out.push_str(if mode == Mode::Cell { "<br>" } else { "\\\n" });
                line_start = mode != Mode::Cell;
                i += 1;
            }
            Tok::Ch(_, style) => {
                let mut run = String::new();
                while let Some(Tok::Ch(c, s)) = toks.get(i) {
                    if *s != style {
                        break;
                    }
                    run.push(*c);
                    i += 1;
                }
                if let Some(l) = style.link.filter(|l| auto.contains(l)) {
                    close_all(&mut out, &mut open, &mut link);
                    if last_auto != Some(l) {
                        out.push('<');
                        out.push_str(&links[l].url);
                        out.push('>');
                        last_auto = Some(l);
                    }
                    line_start = false;
                    continue;
                }
                last_auto = None;
                if style.link != link {
                    close_all(&mut out, &mut open, &mut link);
                    if let Some(l) = style.link {
                        // A `!` just before would make the link an image.
                        if ends_with_unescaped(&out, '!') {
                            out.pop();
                            out.push_str("\\!");
                        }
                        out.push('[');
                        link = Some(l);
                        line_start = false;
                    }
                }
                let want: Vec<&'static str> = [
                    (style.bold, "**"),
                    (style.italic, "*"),
                    (style.strike, "~~"),
                ]
                .iter()
                .filter(|(on, _)| *on)
                .map(|(_, d)| *d)
                .collect();
                // Close what this run does not have, from the innermost.
                let keep = open.iter().zip(&want).take_while(|(a, b)| a == b).count();
                while open.len() > keep {
                    if let Some(d) = open.pop() {
                        out.push_str(d);
                    }
                }
                for d in &want[keep..] {
                    out.push_str(d);
                    open.push(d);
                    line_start = false;
                }
                if style.code {
                    // In a table cell a pipe ends the cell even inside a code
                    // span: GFM takes `\|` there and shows `|`.
                    let run = if mode == Mode::Cell {
                        run.replace('|', "\\|")
                    } else {
                        run
                    };
                    let (o, c) = crate::commands::code_fence(&run);
                    out.push_str(&o);
                    out.push_str(&run);
                    out.push_str(&c);
                } else {
                    escape_into(&mut out, &run, line_start, mode);
                }
                line_start = false;
            }
        }
    }
    close_all(&mut out, &mut open, &mut link);
    out
}

/// Whether `out` ends with `c` not escaped (an even run of backslashes
/// before it).
fn ends_with_unescaped(out: &str, c: char) -> bool {
    out.strip_suffix(c)
        .is_some_and(|before| (before.len() - before.trim_end_matches('\\').len()) % 2 == 0)
}

/// Escapes text so that it stays text: nothing in it may turn into
/// Markdown, least of all a link, an image, HTML or math the HTML did not
/// ask for. Addresses in the text are broken (`\:` before `//`, `www\.`,
/// `\@`) so they do not become autolinks, which would otherwise swallow
/// the backslash of an escape after them.
fn escape_into(out: &mut String, run: &str, line_start: bool, mode: Mode) {
    let chars: Vec<char> = run.chars().collect();
    // `1.` or `1)` at a line start would start a list.
    let digits = chars.iter().take_while(|d| d.is_ascii_digit()).count();
    let list_delim = (line_start && digits > 0 && matches!(chars.get(digits), Some('.' | ')')))
        .then_some(digits);
    for (k, &c) in chars.iter().enumerate() {
        let escape = match c {
            '*' | '_' | '`' | '<' | '~' | '\\' | '$' | '|' | '@' | '[' | ']' => true,
            // Only an image needs it.
            '!' => chars.get(k + 1) == Some(&'['),
            '#' => mode == Mode::Heading || (line_start && k == 0),
            ':' => chars.get(k + 1) == Some(&'/') && chars.get(k + 2) == Some(&'/'),
            '.' => {
                // `www.` starting a word.
                list_delim == Some(k)
                    || (k >= 3
                        && chars[k - 3..k]
                            .iter()
                            .collect::<String>()
                            .eq_ignore_ascii_case("www")
                        && (k == 3 || !chars[k - 4].is_alphanumeric()))
            }
            '&' => {
                let rest: String = chars[k + 1..].iter().take(33).collect();
                rest.find(';').is_some_and(|semi| {
                    semi > 0
                        && rest[..semi]
                            .chars()
                            .all(|ch| ch.is_ascii_alphanumeric() || ch == '#')
                })
            }
            '-' | '+' | '>' | '=' => line_start && k == 0,
            _ => list_delim == Some(k),
        };
        if escape {
            out.push('\\');
        }
        out.push(c);
    }
}

// ---------------------------------------------------------------- tables

#[derive(Default)]
struct TableBuild {
    rows: Vec<Vec<String>>,
    header_rows: usize,
    in_head: bool,
    row: Option<Vec<String>>,
    in_cell: bool,
}

impl TableBuild {
    fn end_cell(&mut self, items: &mut Vec<Inline>, links: &[LinkOut]) {
        if self.in_cell {
            let cell = render_inline(items, links, Mode::Cell);
            items.clear();
            self.row.get_or_insert_with(Vec::new).push(cell);
            self.in_cell = false;
        }
    }

    fn end_row(&mut self, items: &mut Vec<Inline>, links: &[LinkOut]) {
        self.end_cell(items, links);
        if let Some(row) = self.row.take() {
            if self.in_head {
                self.header_rows += 1;
            }
            self.rows.push(row);
        }
    }

    /// The table's lines, or `None` when they would pass [`MAX_OUTPUT`]
    /// (padding short rows multiplies a table's size).
    fn lines(mut self) -> Option<Vec<String>> {
        if self.rows.is_empty() {
            return Some(Vec::new());
        }
        let columns = self
            .rows
            .iter()
            .map(Vec::len)
            .max()
            .unwrap_or(0)
            .clamp(1, MAX_COLUMNS);
        let size: usize = self
            .rows
            .iter()
            .map(|r| r.iter().map(|c| c.len() + 3).sum::<usize>() + 3 * columns + 2)
            .sum();
        if size > MAX_OUTPUT {
            return None;
        }
        for row in &mut self.rows {
            row.resize(columns, String::new());
        }
        let line = |cells: &[String]| {
            let mut s = String::from("|");
            for c in cells {
                s.push(' ');
                s.push_str(c);
                s.push_str(" |");
            }
            s
        };
        let mut out = vec![line(&self.rows[0])];
        out.push(format!("|{}", " --- |".repeat(columns)));
        for row in &self.rows[1..] {
            out.push(line(row));
        }
        Some(out)
    }
}

// ---------------------------------------------------------------- converter

#[derive(Default)]
struct Converter {
    frames: Vec<Frame>,
    out: Out,
    inline: Vec<Inline>,
    links: Vec<LinkOut>,
    heading: Option<u8>,
    pre: Option<(String, Option<String>)>,
    table: Option<TableBuild>,
    /// Tables inside the one being built: their cells flow as text.
    inner_tables: usize,
    /// Word's list glyph between `<![if !supportLists]>` and `<![endif]>`.
    glyph_comment: bool,
    glyph: String,
    images_dropped: bool,
    mono_chars: usize,
    other_chars: usize,
    /// Some non-blank text was added to `inline` since it was last empty.
    inline_text: bool,
    /// Bytes of tables written so far.
    table_bytes: usize,
    /// Past a limit: the conversion is abandoned and the plain text pasted
    /// (it fails closed rather than lose track of what is dropped).
    failed: bool,
}

impl Converter {
    fn state(&self) -> State {
        self.frames
            .last()
            .map(|f| f.state.clone())
            .unwrap_or_default()
    }

    fn event(&mut self, ev: Event) {
        match ev {
            Event::Start {
                name,
                attrs,
                self_closing,
            } => self.start(name, &attrs, self_closing),
            Event::End(name) => self.end(&name),
            Event::Text(t) => self.text(&t),
            Event::Comment(c) => {
                let c = c.trim();
                if c.eq_ignore_ascii_case("[if !supportLists]") {
                    self.glyph_comment = true;
                    self.glyph.clear();
                } else if c.eq_ignore_ascii_case("[endif]") && self.glyph_comment {
                    self.glyph_comment = false;
                    self.word_glyph();
                }
            }
        }
    }

    fn text(&mut self, t: &str) {
        let state = self.state();
        if state.drop {
            return;
        }
        if self.glyph_comment || state.glyph {
            self.glyph.push_str(t);
            return;
        }
        let visible = t.chars().filter(|c| !c.is_whitespace()).count();
        if state.mono || state.pre || state.style.code {
            self.mono_chars += visible;
        } else {
            self.other_chars += visible;
        }
        if let Some((buf, _)) = &mut self.pre {
            if buf.is_empty() && t.starts_with('\n') {
                buf.push_str(&t[1..]);
            } else {
                buf.push_str(t);
            }
            return;
        }
        if let Some(table) = &self.table
            && !table.in_cell
        {
            return;
        }
        if self.inline.is_empty() {
            self.inline_text = false;
        }
        self.inline_text |= visible > 0;
        self.inline.push(Inline::Text(t.to_string(), state.style));
    }

    fn start(&mut self, name: String, attrs: &[(String, String)], self_closing: bool) {
        let parent = self.state();
        if parent.drop {
            if !VOID.contains(&name.as_str()) && !self_closing {
                if self.frames.len() >= MAX_DEPTH {
                    self.failed = true;
                    return;
                }
                self.frames.push(Frame {
                    name,
                    state: parent,
                    owns: None,
                });
            }
            return;
        }
        let n = name.as_str();
        match n {
            "img" | "picture" => {
                // Google Docs draws a checklist's boxes as images.
                let checkbox = attr(attrs, "aria-roledescription") == Some("checkbox");
                self.images_dropped |= !checkbox;
                if n == "img" {
                    return;
                }
            }
            "br" => {
                self.line_break();
                return;
            }
            "hr" => {
                if self.pre.is_none() && self.table.is_none() {
                    self.flush();
                    self.end_word_lists();
                    self.out.block(&["---".to_string()]);
                }
                return;
            }
            "input" => {
                if attr(attrs, "type").is_some_and(|t| t.eq_ignore_ascii_case("checkbox")) {
                    self.checkbox(attr(attrs, "checked").is_some());
                }
                return;
            }
            _ => {}
        }
        if has_class(attrs, "checkbox-on") || has_class(attrs, "checkbox-off") {
            self.checkbox(has_class(attrs, "checkbox-on"));
        }
        if VOID.contains(&n) || self_closing && !BLOCKS.contains(&n) {
            return;
        }
        // Implicit ends, as HTML has them.
        match n {
            "p" => self.close_open("p", &["li", "td", "th", "blockquote", "div"]),
            "li" => self.close_open("li", &["ul", "ol"]),
            "td" | "th" => self.close_open_any(&["td", "th"], &["tr", "table"]),
            "tr" => self.close_open("tr", &["table"]),
            _ => {}
        }
        if self.frames.len() >= MAX_DEPTH {
            // Fail closed: past the limit an element could not be tracked,
            // so what it would drop (a script, a template, a hidden span)
            // would show.
            self.failed = true;
            return;
        }
        let mut state = parent.clone();
        let mut owns = None;
        let props = style_props(attrs);
        for (k, v) in &props {
            match k.as_str() {
                "font-weight" => {
                    let w: u32 = v.parse().unwrap_or(match v.as_str() {
                        "bold" | "bolder" => 700,
                        _ => 400,
                    });
                    state.style.bold = w >= 600;
                }
                "font-style" => state.style.italic = v.contains("italic") || v.contains("oblique"),
                "text-decoration" | "text-decoration-line" => {
                    state.style.strike = v.contains("line-through")
                }
                "font-family" if MONO_FONTS.iter().any(|f| v.contains(f)) => state.mono = true,
                "mso-list" if v == "ignore" => state.glyph = true,
                "display" if v == "none" => state.drop = true,
                _ => {}
            }
        }
        if DROPPED.contains(&n) {
            state.drop = true;
        }
        match n {
            "strong" | "b" if !props.iter().any(|(k, _)| k == "font-weight") => {
                state.style.bold = true
            }
            "em" | "i" | "cite" | "dfn" | "var"
                if !props.iter().any(|(k, _)| k == "font-style") =>
            {
                state.style.italic = true
            }
            "s" | "del" | "strike" => state.style.strike = true,
            "code" | "kbd" | "samp" | "tt" => {
                state.mono = true;
                match &mut self.pre {
                    None => state.style.code = true,
                    Some((_, lang)) => {
                        if lang.is_none() {
                            *lang = language(attrs);
                        }
                    }
                }
            }
            "a" => {
                state.style.link = attr(attrs, "href").and_then(allowed_link).map(|url| {
                    self.links.push(url);
                    self.links.len() - 1
                });
            }
            _ => {}
        }
        if !state.drop && BLOCKS.contains(&n) {
            owns = self.block_start(n, attrs, &props, &mut state);
            if n == "li" && attr(attrs, "role") == Some("checkbox") {
                self.checkbox(attr(attrs, "aria-checked") == Some("true"));
            }
        }
        self.frames.push(Frame { name, state, owns });
    }

    /// Closes an open `name` element if one is open above the nearest of
    /// `scope`.
    fn close_open(&mut self, name: &str, scope: &[&str]) {
        self.close_open_any(&[name], scope);
    }

    fn close_open_any(&mut self, names: &[&str], scope: &[&str]) {
        for i in (0..self.frames.len()).rev() {
            let f = self.frames[i].name.as_str();
            if names.contains(&f) {
                self.pop_frames(i);
                return;
            }
            if scope.contains(&f) {
                return;
            }
        }
    }

    fn end(&mut self, name: &str) {
        if let Some(i) = self.frames.iter().rposition(|f| f.name == name) {
            self.pop_frames(i);
        } else if name == "br" {
            // `</br>` is a break, as browsers have it.
            self.line_break();
        }
    }

    /// Closes frames from the top down to and including `index`.
    fn pop_frames(&mut self, index: usize) {
        while self.frames.len() > index {
            let Some(frame) = self.frames.pop() else {
                break;
            };
            if !frame.state.drop {
                self.block_end(&frame);
            }
            if frame.state.glyph && !self.state().glyph {
                self.word_glyph();
            }
        }
    }

    fn line_break(&mut self) {
        if self.state().drop {
            return;
        }
        if let Some((buf, _)) = &mut self.pre {
            buf.push('\n');
            return;
        }
        if self.table.as_ref().is_some_and(|t| !t.in_cell) {
            return;
        }
        if self.inline.is_empty() {
            self.inline_text = false;
        }
        self.inline.push(Inline::Break);
    }

    /// A task box before an item's text.
    fn checkbox(&mut self, checked: bool) {
        // A running flag, not a scan: a page of checkboxes stays linear.
        if !self.inline.is_empty() && self.inline_text {
            return;
        }
        if let Some(Container {
            kind:
                ContainerKind::Item {
                    first,
                    pending: true,
                    ..
                },
            ..
        }) = self.out.containers.last_mut()
            && !first.contains('[')
        {
            first.push_str(if checked { "[x] " } else { "[ ] " });
        }
    }

    /// Writes the pending inline content as a paragraph or heading.
    fn flush(&mut self) {
        if self.inline.is_empty() {
            return;
        }
        if self.table.as_ref().is_some_and(|t| t.in_cell) {
            // A block inside a cell: a line break in the cell.
            if !matches!(self.inline.last(), Some(Inline::Break)) {
                self.inline.push(Inline::Break);
            }
            return;
        }
        let items = std::mem::take(&mut self.inline);
        let mode = if self.heading.is_some() {
            Mode::Heading
        } else {
            Mode::Paragraph
        };
        let text = render_inline(&items, &self.links, mode);
        if text.is_empty() {
            return;
        }
        if text.len() > MAX_OUTPUT {
            self.failed = true;
            return;
        }
        let text = match self.heading {
            Some(level) => format!("{} {text}", "#".repeat(level as usize)),
            None => text,
        };
        let lines: Vec<String> = text.split('\n').map(str::to_string).collect();
        self.out.block(&lines);
    }

    fn block_start(
        &mut self,
        n: &str,
        attrs: &[(String, String)],
        props: &[(String, String)],
        state: &mut State,
    ) -> Option<u32> {
        if self.pre.is_some() {
            if let Some((buf, _)) = &mut self.pre
                && !buf.is_empty()
                && !buf.ends_with('\n')
                && matches!(n, "div" | "p")
            {
                buf.push('\n');
            }
            return None;
        }
        if self.table.is_some() {
            if n == "table" {
                self.inner_tables += 1;
                return None;
            }
            if self.inner_tables > 0 {
                // A table in a cell flows as text.
                if matches!(n, "td" | "th" | "tr") {
                    self.inline.push(Inline::Text(" ".into(), Style::default()));
                }
                return None;
            }
            let table = self.table.as_mut()?;
            match n {
                "thead" => table.in_head = true,
                "tr" => table.end_row(&mut self.inline, &self.links),
                "td" | "th" => {
                    table.end_cell(&mut self.inline, &self.links);
                    self.inline.clear();
                    table.in_cell = true;
                }
                _ => self.flush(),
            }
            return None;
        }
        self.flush();
        let word_level = props
            .iter()
            .find(|(k, _)| k == "mso-list")
            .and_then(|(_, v)| word_level(v));
        if n == "p"
            && let Some(level) = word_level
        {
            return self.word_item(level);
        }
        self.end_word_lists();
        match n {
            "h1" | "h2" | "h3" | "h4" | "h5" | "h6" => {
                self.heading = n[1..].parse().ok();
                None
            }
            "pre" => {
                state.mono = true;
                self.pre = Some((String::new(), language(attrs)));
                None
            }
            "table" => {
                self.table = Some(TableBuild::default());
                None
            }
            "blockquote" if self.out.nesting() < MAX_NEST => {
                Some(self.out.push_container(ContainerKind::Quote))
            }
            "ul" | "ol" if self.out.nesting() < MAX_NEST => {
                let mut first_owned = None;
                // A list straight inside a list (Google Docs) belongs to
                // the item before it.
                if let Some(ContainerKind::List { width, .. }) =
                    self.out.containers.last().map(|c| &c.kind)
                {
                    let pad = " ".repeat(*width);
                    first_owned = Some(self.out.push_container(ContainerKind::Item {
                        first: pad.clone(),
                        rest: pad,
                        pending: false,
                    }));
                }
                let start = attr(attrs, "start")
                    .and_then(|s| s.trim().parse::<u64>().ok())
                    .unwrap_or(1)
                    .min(999_999_999);
                let id = self.out.push_container(ContainerKind::List {
                    ordered: n == "ol",
                    next: start,
                    width: 2,
                    word: false,
                });
                Some(first_owned.unwrap_or(id))
            }
            "li" => self.list_item(),
            _ => None,
        }
    }

    fn list_item(&mut self) -> Option<u32> {
        let nested = self
            .out
            .containers
            .iter()
            .any(|c| matches!(c.kind, ContainerKind::Item { .. }));
        let depth = self.out.containers.len().saturating_sub(1);
        let closed = self.out.just_closed;
        let Some(Container {
            id: list_id,
            kind:
                ContainerKind::List {
                    ordered,
                    next,
                    width,
                    word,
                },
        }) = self.out.containers.last_mut()
        else {
            return None;
        };
        let list_id = *list_id;
        let from_one = !*ordered || *next == 1;
        let same_as_closed = !*word && closed == Some((*ordered, depth));
        let marker = if *ordered {
            let m = format!("{next}. ");
            // Nine digits at most: a longer number is no list marker.
            *next = (*next + 1).min(999_999_999);
            m
        } else {
            "- ".to_string()
        };
        *width = marker.len();
        let rest = " ".repeat(marker.len());
        // Items of one list follow each other on the next line; a nested
        // list's first item follows its parent's text, unless it is a
        // numbered list not starting at 1 (it could not interrupt it).
        let continuing = self.out.last_path.contains(&list_id);
        let id = self.out.push_container(ContainerKind::Item {
            first: marker,
            rest,
            pending: true,
        });
        self.out.tight = continuing || same_as_closed || (nested && from_one);
        Some(id)
    }

    fn block_end(&mut self, frame: &Frame) {
        let n = frame.name.as_str();
        if !BLOCKS.contains(&n) {
            return;
        }
        if n == "pre" {
            if let Some((buf, lang)) = self.pre.take() {
                self.code_block(&buf, lang.as_deref());
            }
            return;
        }
        if self.pre.is_some() {
            if matches!(n, "div" | "p")
                && let Some((buf, _)) = &mut self.pre
                && !buf.ends_with('\n')
            {
                buf.push('\n');
            }
            return;
        }
        if self.table.is_some() {
            if self.inner_tables > 0 {
                if n == "table" {
                    self.inner_tables -= 1;
                }
                return;
            }
            let Some(table) = self.table.as_mut() else {
                return;
            };
            match n {
                "td" | "th" => table.end_cell(&mut self.inline, &self.links),
                "tr" => table.end_row(&mut self.inline, &self.links),
                "thead" => {
                    table.end_row(&mut self.inline, &self.links);
                    table.in_head = false;
                }
                "table" => {
                    table.end_row(&mut self.inline, &self.links);
                    if let Some(table) = self.table.take() {
                        self.emit_table(table);
                    }
                    self.inline.clear();
                }
                _ => self.flush(),
            }
            return;
        }
        self.flush();
        if matches!(n, "h1" | "h2" | "h3" | "h4" | "h5" | "h6") {
            self.heading = None;
        }
        if let Some(id) = frame.owns {
            self.out.pop_to(id);
        }
    }

    /// Writes a table, within the tables' budget ([`MAX_TABLE_BYTES`]).
    fn emit_table(&mut self, table: TableBuild) {
        match table.lines() {
            Some(lines) => {
                self.table_bytes += lines.iter().map(|l| l.len() + 1).sum::<usize>();
                if self.table_bytes > MAX_TABLE_BYTES {
                    self.failed = true;
                } else {
                    self.out.block(&lines);
                }
            }
            None => self.failed = true,
        }
    }

    fn code_block(&mut self, code: &str, lang: Option<&str>) {
        let code = code.trim_end_matches(['\n', '\r']);
        if code.trim().is_empty() {
            return;
        }
        let mut longest = 0;
        let mut run = 0;
        for c in code.chars() {
            if c == '`' {
                run += 1;
                longest = longest.max(run);
            } else {
                run = 0;
            }
        }
        let fence = "`".repeat((longest + 1).max(3));
        let mut lines = vec![format!("{fence}{}", lang.unwrap_or(""))];
        lines.extend(
            code.split('\n')
                .map(|l| l.trim_end_matches('\r').to_string()),
        );
        lines.push(fence);
        self.out.block(&lines);
    }

    // ---------------------------------------------------------- Word lists

    fn word_owned(&self, id: u32) -> bool {
        // An item belongs to a Word list when the list right under it does.
        let Some(pos) = self.out.containers.iter().position(|c| c.id == id) else {
            return false;
        };
        pos > 0
            && matches!(
                self.out.containers[pos - 1].kind,
                ContainerKind::List { word: true, .. }
            )
    }

    fn word_depth(&self) -> usize {
        self.out
            .containers
            .iter()
            .filter(|c| matches!(c.kind, ContainerKind::List { word: true, .. }))
            .count()
    }

    /// A Word list paragraph at `level` (1-based): its item, in lists made
    /// for it.
    fn word_item(&mut self, level: usize) -> Option<u32> {
        let level = level.clamp(1, MAX_NEST);
        while self.word_depth() > level {
            self.pop_last_word_list();
        }
        if self.word_depth() == level {
            // A sibling: close the open item of this list.
            if matches!(
                self.out.containers.last().map(|c| &c.kind),
                Some(ContainerKind::Item { .. })
            ) {
                let id = self.out.containers[self.out.containers.len() - 1].id;
                self.out.pop_to(id);
            }
        }
        while self.word_depth() < level {
            if self.word_depth() > 0
                && let Some(ContainerKind::List { width, .. }) =
                    self.out.containers.last().map(|c| &c.kind)
            {
                let pad = " ".repeat(*width);
                self.out.push_container(ContainerKind::Item {
                    first: pad.clone(),
                    rest: pad,
                    pending: false,
                });
            }
            self.out.push_container(ContainerKind::List {
                ordered: false,
                next: 1,
                width: 2,
                word: true,
            });
        }
        self.list_item();
        None
    }

    fn pop_last_word_list(&mut self) {
        if let Some(c) = self
            .out
            .containers
            .iter()
            .rev()
            .find(|c| matches!(c.kind, ContainerKind::List { word: true, .. }))
        {
            let id = c.id;
            self.out.pop_to(id);
            // A padding item made for a deeper list goes with it.
            if let Some(Container {
                kind:
                    ContainerKind::Item {
                        pending: false,
                        first,
                        ..
                    },
                id,
            }) = self.out.containers.last()
                && first.trim().is_empty()
                && self.word_owned(*id)
            {
                let id = *id;
                self.out.pop_to(id);
            }
        }
    }

    fn end_word_lists(&mut self) {
        while self.word_depth() > 0 {
            self.pop_last_word_list();
        }
    }

    /// Word's glyph tells a numbered list from a bulleted one.
    fn word_glyph(&mut self) {
        let glyph = std::mem::take(&mut self.glyph);
        let g = glyph.trim().trim_matches('\u{a0}').trim();
        let ordered = g.strip_suffix(['.', ')']).is_some_and(|n| {
            !n.is_empty() && n.len() <= 6 && n.chars().all(|c| c.is_ascii_alphanumeric())
        });
        if !ordered {
            return;
        }
        let len = self.out.containers.len();
        if len < 2 {
            return;
        }
        let (lists, items) = self.out.containers.split_at_mut(len - 1);
        if let (
            Some(Container {
                kind:
                    ContainerKind::List {
                        ordered: list_ordered,
                        next,
                        width,
                        word: true,
                    },
                ..
            }),
            Container {
                kind:
                    ContainerKind::Item {
                        first,
                        rest,
                        pending: true,
                    },
                ..
            },
        ) = (lists.last_mut(), &mut items[0])
        {
            // Only the first item needs it: the next ones are numbered by
            // the list, now known to be ordered.
            if !*list_ordered {
                *list_ordered = true;
                *next = 2;
                *first = "1. ".to_string();
                *rest = "   ".to_string();
                *width = 3;
            }
        }
    }

    fn finish(&mut self) {
        if !self.frames.is_empty() {
            self.pop_frames(0);
        }
        if let Some((buf, lang)) = self.pre.take() {
            self.code_block(&buf, lang.as_deref());
        }
        if let Some(mut table) = self.table.take() {
            table.end_row(&mut self.inline, &self.links);
            self.inline.clear();
            self.emit_table(table);
        }
        self.flush();
    }
}

fn word_level(v: &str) -> Option<usize> {
    let i = v.find("level")?;
    let digits: String = v[i + 5..]
        .chars()
        .take_while(char::is_ascii_digit)
        .collect();
    digits.parse().ok()
}

/// Only web and e-mail links stay links.
fn allowed_link(href: &str) -> Option<LinkOut> {
    let href = href.trim();
    let lower = href.to_ascii_lowercase();
    if !(lower.starts_with("https://")
        || lower.starts_with("http://")
        || lower.starts_with("mailto:"))
    {
        return None;
    }
    if href.chars().any(|c| c.is_control()) {
        return None;
    }
    let mut out = String::with_capacity(href.len());
    for c in href.chars() {
        match c {
            ' ' => out.push_str("%20"),
            '(' => out.push_str("%28"),
            ')' => out.push_str("%29"),
            '<' => out.push_str("%3C"),
            '>' => out.push_str("%3E"),
            // A backslash would escape, a pipe end a table cell, a backtick
            // open a code span that outranks the link.
            '\\' => out.push_str("%5C"),
            '|' => out.push_str("%7C"),
            '`' => out.push_str("%60"),
            c => out.push(c),
        }
    }
    Some(LinkOut {
        // An `&` could start a character reference in the destination.
        written: out.replace('&', "\\&"),
        href: href.to_string(),
        url: out,
    })
}

/// A link the converter writes.
#[derive(Clone, Debug)]
struct LinkOut {
    /// The destination as written in the Markdown.
    written: String,
    /// What the parser reads it back as (the backstop's check).
    url: String,
    /// The `href` as the page gave it.
    href: String,
}

impl LinkOut {
    /// Whether a link showing `text` is better written as an autolink: its
    /// text is its own address, and the address needs no escape (an
    /// autolink takes no escapes and no character references).
    fn autolinks(&self, text: &str) -> bool {
        let text = text.trim();
        let same = text == self.href || self.href.strip_prefix("mailto:") == Some(text);
        same && self.url == self.href && !self.url.contains(['&', '\\'])
    }
}

#[cfg(test)]
mod tests;
