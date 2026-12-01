//! One test per command of the key table. In the texts, `‸` is the caret,
//! `«` the selection's anchor and `»` its head.

use super::*;

fn parse(s: &str) -> (String, Selection) {
    let mut text = String::new();
    let (mut anchor, mut head) = (None, None);
    for c in s.chars() {
        match c {
            '‸' => {
                anchor = Some(text.len());
                head = Some(text.len());
            }
            '«' => anchor = Some(text.len()),
            '»' => head = Some(text.len()),
            c => text.push(c),
        }
    }
    let head = head.or(anchor).unwrap_or(text.len());
    (text, Selection::new(anchor.unwrap_or(head), head))
}

fn show(text: &str, sel: Selection) -> String {
    let mut out = String::new();
    for (i, c) in text
        .char_indices()
        .chain(std::iter::once((text.len(), '\0')))
    {
        if sel.is_empty() && i == sel.head {
            out.push('‸');
        } else if !sel.is_empty() && i == sel.anchor {
            out.push('«');
        } else if !sel.is_empty() && i == sel.head {
            out.push('»');
        }
        if c != '\0' {
            out.push(c);
        }
    }
    out
}

fn apply(text: &str, change: &Change) -> String {
    let mut t = text.to_string();
    change.edit.apply(&mut t);
    // Bytes outside the edit are untouched.
    assert_eq!(
        &t[..change.edit.range.start],
        &text[..change.edit.range.start]
    );
    let tail = text.len() - change.edit.range.end;
    assert_eq!(&t[t.len() - tail..], &text[change.edit.range.end..]);
    show(&t, change.selection)
}

fn run(input: &str, f: impl Fn(&Ctx) -> Option<Change>) -> Option<String> {
    let (text, sel) = parse(input);
    let outline = Outline::parse(&text);
    let ctx = Ctx::new(&text, &outline, sel);
    f(&ctx).map(|c| apply(&text, &c))
}

fn key(input: &str, f: impl Fn(&Ctx) -> KeyResult) -> String {
    let (text, sel) = parse(input);
    let outline = Outline::parse(&text);
    let ctx = Ctx::new(&text, &outline, sel);
    match f(&ctx) {
        KeyResult::Changed(c) => apply(&text, &c),
        KeyResult::Consumed => "<consumed>".into(),
        KeyResult::Pass => "<pass>".into(),
    }
}

fn mark(input: &str, m: Mark) -> Option<String> {
    run(input, |c| toggle_mark(c, m))
}

#[test]
fn bold_wraps_the_selection() {
    assert_eq!(
        mark("Ask «Alexandre» now", Mark::Bold).unwrap(),
        "Ask **«Alexandre»** now"
    );
    // Whitespace at the selection's ends stays outside.
    assert_eq!(
        mark("Ask« Alexandre »now", Mark::Bold).unwrap(),
        "Ask **«Alexandre»** now"
    );
}

#[test]
fn bold_wraps_the_word_at_the_caret() {
    assert_eq!(
        mark("Ask Alex‸andre now", Mark::Bold).unwrap(),
        "Ask **Alex‸andre** now"
    );
}

#[test]
fn bold_inserts_a_pair_with_no_word() {
    assert_eq!(mark("Ask ‸ now", Mark::Bold).unwrap(), "Ask **‸** now");
}

#[test]
fn bold_inside_a_span_removes_it() {
    assert_eq!(
        mark("Ask **Alex‸andre** now", Mark::Bold).unwrap(),
        "Ask Alex‸andre now"
    );
    assert_eq!(
        mark("Ask __«Alexandre»__ now", Mark::Bold).unwrap(),
        "Ask «Alexandre» now"
    );
    // On the span's edge, the caret is not inside it.
    assert_eq!(
        mark("Ask **Alexandre**‸ now", Mark::Bold).unwrap(),
        "Ask **Alexandre****‸** now"
    );
}

#[test]
fn italic_toggles() {
    assert_eq!(mark("a «b» c", Mark::Italic).unwrap(), "a *«b»* c");
    assert_eq!(mark("a _b‸c_ d", Mark::Italic).unwrap(), "a b‸c d");
    // Italic inside bold nests.
    assert_eq!(mark("**bo‸ld**", Mark::Italic).unwrap(), "***bo‸ld***");
}

#[test]
fn strikethrough_toggles() {
    assert_eq!(mark("«gone»", Mark::Strike).unwrap(), "~~«gone»~~");
    assert_eq!(mark("~~go‸ne~~", Mark::Strike).unwrap(), "go‸ne");
    assert_eq!(mark("~go‸ne~", Mark::Strike).unwrap(), "go‸ne");
}

#[test]
fn inline_code_toggles_with_a_longer_fence() {
    assert_eq!(
        mark("run «cargo» now", Mark::Code).unwrap(),
        "run `«cargo»` now"
    );
    assert_eq!(mark("«a`b»", Mark::Code).unwrap(), "``«a`b»``");
    assert_eq!(mark("«`a»", Mark::Code).unwrap(), "`` «`a» ``");
    assert_eq!(
        mark("run `car‸go` now", Mark::Code).unwrap(),
        "run car‸go now"
    );
    assert_eq!(mark("`` `a‸` ``", Mark::Code).unwrap(), "`a‸`");
}

#[test]
fn marks_wrap_each_line_of_a_multi_line_selection() {
    // An end of the selection where delimiters are inserted moves past them.
    assert_eq!(
        mark("- «one\n- two»", Mark::Bold).unwrap(),
        "- **«one**\n- **two**»"
    );
    assert_eq!(
        mark("«# Title\n\nText»", Mark::Italic).unwrap(),
        "«# *Title*\n\n*Text*»"
    );
}

#[test]
fn marks_do_nothing_in_code() {
    assert_eq!(mark("```\nco‸de\n```", Mark::Bold), None);
}

fn heading(input: &str, level: u8) -> Option<String> {
    run(input, |c| set_heading(c, level))
}

#[test]
fn heading_keys() {
    assert_eq!(heading("Ti‸tle", 1).unwrap(), "# Ti‸tle");
    assert_eq!(heading("# Ti‸tle", 1).unwrap(), "Ti‸tle");
    assert_eq!(heading("# Ti‸tle", 2).unwrap(), "## Ti‸tle");
    assert_eq!(heading("## Title ##‸", 2).unwrap(), "Title‸");
    assert_eq!(heading("one\ntw‸o", 3).unwrap(), "one\n### tw‸o");
    assert_eq!(heading("- it‸em", 2).unwrap(), "- ## it‸em");
    assert_eq!(heading("> quo‸te", 1).unwrap(), "> # quo‸te");
    // "Text" on a paragraph changes nothing.
    assert_eq!(heading("Ti‸tle", 0), None);
    assert_eq!(heading("### Ti‸tle", 0).unwrap(), "Ti‸tle");
}

#[test]
fn heading_keys_on_setext_headings() {
    assert_eq!(
        heading("Ti‸tle\n=====\n\nNext", 1).unwrap(),
        "Ti‸tle\n\nNext"
    );
    assert_eq!(heading("Ti‸tle\n-----", 1).unwrap(), "# Ti‸tle");
    assert_eq!(heading("One\ntw‸o\n===", 2).unwrap(), "## One tw‸o");
}

fn list(input: &str, kind: ListKind) -> Option<String> {
    run(input, |c| toggle_list(c, kind))
}

#[test]
fn list_keys_add_markers() {
    assert_eq!(
        list("«one\ntwo\n\nthree»", ListKind::Numbered).unwrap(),
        "1. «one\n2. two\n\n3. three»"
    );
    assert_eq!(list("o‸ne", ListKind::Bulleted).unwrap(), "- o‸ne");
    assert_eq!(list("- o‸ne", ListKind::Task).unwrap(), "- [ ] o‸ne");
    assert_eq!(
        list("«1. a\n2. b»", ListKind::Bulleted).unwrap(),
        "«- a\n- b»"
    );
    // Numbers count per indentation.
    assert_eq!(
        list("«a\n  b\n  c\nd»", ListKind::Numbered).unwrap(),
        "1. «a\n  1. b\n  2. c\n2. d»"
    );
    assert_eq!(list("> quo‸te", ListKind::Bulleted).unwrap(), "> - quo‸te");
}

#[test]
fn list_keys_remove_markers_of_their_kind() {
    assert_eq!(list("«- a\n* b»", ListKind::Bulleted).unwrap(), "«a\nb»");
    assert_eq!(list("«1. a\n2) b»", ListKind::Numbered).unwrap(), "«a\nb»");
    assert_eq!(list("- [x] do‸ne", ListKind::Task).unwrap(), "do‸ne");
}

#[test]
fn list_keys_skip_code() {
    assert_eq!(
        list("«a\n```\ncode\n```\nb»", ListKind::Bulleted).unwrap(),
        "- «a\n```\ncode\n```\n- b»"
    );
}

#[test]
fn quote_toggles() {
    assert_eq!(run("«a\n\nb»", toggle_quote).unwrap(), "> «a\n>\n> b»");
    assert_eq!(run("«> a\n>\n> b»", toggle_quote).unwrap(), "«a\n\nb»");
}

fn enter_on(input: &str) -> String {
    let (text, sel) = parse(input);
    let outline = Outline::parse(&text);
    apply(&text, &enter(&Ctx::new(&text, &outline, sel)))
}

#[test]
fn enter_makes_a_new_paragraph() {
    assert_eq!(enter_on("Alexandre ‸wrote"), "Alexandre \n\n‸wrote");
    assert_eq!(enter_on("# Title‸"), "# Title\n\n‸");
    assert_eq!(enter_on("a\n‸\nb"), "a\n\n‸\nb");
}

#[test]
fn enter_continues_a_list() {
    assert_eq!(enter_on("- a‸"), "- a\n- ‸");
    assert_eq!(enter_on("* a‸"), "* a\n* ‸");
    assert_eq!(enter_on("+ a‸b"), "+ a\n+ ‸b");
    assert_eq!(enter_on("9) a‸"), "9) a\n10) ‸");
    assert_eq!(enter_on("- [x] done‸"), "- [x] done\n- [ ] ‸");
    assert_eq!(enter_on("- a\n  - b‸"), "- a\n  - b\n  - ‸");
    assert_eq!(enter_on("> - a‸"), "> - a\n> - ‸");
    // A caret in the marker splits after it.
    assert_eq!(enter_on("-‸ a"), "- \n- ‸a");
}

#[test]
fn enter_on_an_empty_item_ends_the_list() {
    assert_eq!(enter_on("- a\n- ‸"), "- a\n\n‸");
    assert_eq!(enter_on("1. a\n2. ‸"), "1. a\n\n‸");
    assert_eq!(enter_on("> - a\n> - ‸"), "> - a\n>\n> ‸");
}

#[test]
fn enter_on_an_empty_nested_item_outdents_it() {
    // (A first nested item cannot be empty: it could not interrupt the
    // parent's paragraph. The empty one follows a sibling.)
    assert_eq!(enter_on("- a\n  - b\n  - ‸"), "- a\n  - b\n- ‸");
    assert_eq!(enter_on("1. a\n   - b\n   - ‸"), "1. a\n   - b\n2. ‸");
    assert_eq!(enter_on("- [ ] a\n  - b\n  - ‸"), "- [ ] a\n  - b\n- [ ] ‸");
}

#[test]
fn enter_in_a_quote() {
    assert_eq!(enter_on("> a‸"), "> a\n> ‸");
    assert_eq!(enter_on("> > a‸"), "> > a\n> > ‸");
    assert_eq!(enter_on("> a\n> ‸"), "> a\n\n‸");
    assert_eq!(enter_on("> > a\n> > ‸"), "> > a\n>\n> ‸");
}

#[test]
fn enter_in_code_keeps_the_indentation() {
    assert_eq!(enter_on("```\n    x‸\n```"), "```\n    x\n    ‸\n```");
    assert_eq!(
        enter_on("- a\n\n  ```\n  x‸\n  ```"),
        "- a\n\n  ```\n  x\n  ‸\n  ```"
    );
    assert_eq!(enter_on("---\ntitle: a‸\n---\n"), "---\ntitle: a\n‸\n---\n");
}

#[test]
fn enter_in_a_table_is_a_newline() {
    assert_eq!(
        enter_on("| a | b |\n|---|---|\n| 1 | 2 |‸"),
        "| a | b |\n|---|---|\n| 1 | 2 |\n‸"
    );
}

#[test]
fn enter_uses_the_dominant_line_ending() {
    assert_eq!(enter_on("- a\r\n- b‸"), "- a\r\n- b\r\n- ‸");
    assert_eq!(enter_on("a\r\nb\r\nc\nd‸"), "a\r\nb\r\nc\nd\r\n\r\n‸");
}

#[test]
fn shift_enter_writes_a_visible_break() {
    assert_eq!(key("Alexandre‸ wrote", shift_enter), "Alexandre\\\n‸ wrote");
    assert_eq!(key("- a‸", shift_enter), "- a\\\n  ‸");
    assert_eq!(key("> a‸", shift_enter), "> a\\\n> ‸");
    assert_eq!(key("# Ti‸tle", shift_enter), "<consumed>");
    assert_eq!(
        key("| a‸ | b |\n|---|---|", shift_enter),
        "| a<br>‸ | b |\n|---|---|"
    );
    assert_eq!(key("```\na‸\n```", shift_enter), "```\na\n‸\n```");
}

fn tab(input: &str) -> String {
    key(input, |c| indent(c, false))
}

fn shift_tab(input: &str) -> String {
    key(input, |c| indent(c, true))
}

#[test]
fn tab_indents_an_item_by_its_parent_content_offset() {
    assert_eq!(tab("- a\n- b‸"), "- a\n  - b‸");
    assert_eq!(tab("1. a\n2. b‸"), "1. a\n   2. b‸");
    assert_eq!(tab("10. a\n11. b‸"), "10. a\n    11. b‸");
    assert_eq!(tab("- a\n- b‸\n  - c\n- d"), "- a\n  - b‸\n    - c\n- d");
    assert_eq!(tab("> - a\n> - b‸"), "> - a\n>   - b‸");
    // Several items selected move together.
    assert_eq!(tab("- a\n- «b\n- c»"), "- a\n  - «b\n  - c»");
    // The first item has no parent to go under.
    assert_eq!(tab("- a‸\n- b"), "<consumed>");
}

#[test]
fn shift_tab_outdents_an_item() {
    assert_eq!(shift_tab("- a\n  - b‸"), "- a\n- b‸");
    assert_eq!(shift_tab("1. a\n   - b‸\n     - c"), "1. a\n- b‸\n  - c");
    assert_eq!(shift_tab("- a‸"), "<consumed>");
}

#[test]
fn tab_outside_lists_and_code_passes() {
    assert_eq!(tab("a ‸paragraph"), "<pass>");
    assert_eq!(shift_tab("# He‸ading"), "<pass>");
}

#[test]
fn tab_in_code() {
    // The caret's line is the selected line.
    assert_eq!(tab("```\nfn‸ a\n```"), "```\n    fn‸ a\n```");
    assert_eq!(shift_tab("```\n    fn‸ a\n```"), "```\nfn‸ a\n```");
    assert_eq!(tab("```\n«a\nb»\n```"), "```\n    «a\n    b»\n```");
    assert_eq!(
        shift_tab("```\n    «a\n      b»\n```"),
        "```\n«a\n  b»\n```"
    );
    assert_eq!(
        shift_tab("- x\n\n  ```\n      a‸\n  ```"),
        "- x\n\n  ```\n  a‸\n  ```"
    );
}

fn typed(input: &str, s: &str) -> Option<String> {
    run(input, |c| type_text(c, s))
}

#[test]
fn typing_a_mark_character_over_a_selection_wraps_it() {
    assert_eq!(typed("«a b»", "*").unwrap(), "*«a b»*");
    assert_eq!(typed("«a»", "_").unwrap(), "_«a»_");
    assert_eq!(typed("«a»", "~").unwrap(), "~~«a»~~");
    assert_eq!(typed("«a»", "`").unwrap(), "`«a»`");
    // No selection: the character types itself, never paired.
    assert_eq!(typed("a‸", "*").unwrap(), "a*‸");
    assert_eq!(typed("«a»", "x").unwrap(), "x‸");
    assert_eq!(typed("a\r\nb‸", "\n").unwrap(), "a\r\nb\r\n‸");
}

#[test]
fn task_toggle_changes_one_byte() {
    let text = "- [ ] Ship the installer\n- [X] Tell Alexandre\n";
    let outline = Outline::parse(text);
    let c = toggle_task(text, &outline, 3, Selection::caret(0)).unwrap();
    assert_eq!(c.edit, Edit::new(3..4, "x"));
    let c = toggle_task(text, &outline, 30, Selection::caret(0)).unwrap();
    assert_eq!(c.edit, Edit::new(28..29, " "));
    let plain = "- plain";
    assert_eq!(
        toggle_task(plain, &Outline::parse(plain), 3, Selection::caret(0)),
        None
    );
}

#[test]
fn links() {
    let url = "https://acta.example/plan";
    assert_eq!(
        run("See «the plan» now", |c| set_link(c, url, None)).unwrap(),
        format!("See [the plan]({url})‸ now")
    );
    assert_eq!(
        run("See ‸", |c| set_link(c, url, Some("plan"))).unwrap(),
        format!("See [plan]({url})‸")
    );
    assert_eq!(
        run("[pl‸an](https://old.example \"t\")", |c| set_link(
            c, url, None
        ))
        .unwrap(),
        format!("[pl‸an]({url} \"t\")")
    );
    assert_eq!(
        run("a [pl‸an](https://e.com) b", remove_link).unwrap(),
        "a pl‸an b"
    );
}

#[test]
fn link_addresses_are_checked() {
    let n = |s: &str| normalize_url(s);
    assert_eq!(
        n("acta.example/x").as_deref(),
        Some("https://acta.example/x")
    );
    assert_eq!(
        n("www.example.com").as_deref(),
        Some("https://www.example.com")
    );
    assert_eq!(
        n("localhost:8080").as_deref(),
        Some("https://localhost:8080")
    );
    assert_eq!(n("HTTPS://e.com").as_deref(), Some("HTTPS://e.com"));
    assert_eq!(
        n("mailto:alexandre@example.com").as_deref(),
        Some("mailto:alexandre@example.com")
    );
    assert_eq!(
        n("alexandre@example.com").as_deref(),
        Some("mailto:alexandre@example.com")
    );
    assert_eq!(n("#storage").as_deref(), Some("#storage"));
    assert_eq!(n("file:///c:/x"), None);
    assert_eq!(n("javascript:alert(1)"), None);
    assert_eq!(n("ms-settings:privacy"), None);
    assert_eq!(n("two words.com"), None);
    assert_eq!(n("notes"), None);
}
