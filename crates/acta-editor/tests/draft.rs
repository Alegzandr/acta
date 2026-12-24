//! The draft as the editor drives it: undo grouping (components-editor.md
//! 5, Undo), saving, paste and the task toggle through the draft.

use acta_editor::undo::MAX_STEPS;
use acta_editor::{Clipboard, Command, Draft, KeyResult, ListKind, Mark, Selection, SlashItem};

fn typed(draft: &mut Draft, s: &str, start_ms: u64, gap_ms: u64) {
    for (i, c) in s.chars().enumerate() {
        draft.type_text(&c.to_string(), start_ms + i as u64 * gap_ms);
    }
}

#[test]
fn a_run_of_typing_is_one_step() {
    let mut d = Draft::open("");
    typed(&mut d, "Alexandre", 0, 120);
    assert_eq!(d.text(), "Alexandre");
    assert!(d.undo());
    assert_eq!(d.text(), "");
    assert!(!d.undo(), "an empty history does nothing");
    assert!(d.redo());
    assert_eq!(d.text(), "Alexandre");
    assert_eq!(d.selection(), Selection::caret(9));
}

#[test]
fn a_composition_is_one_step_of_its_own() {
    let mut d = Draft::open("");
    typed(&mut d, "ab", 0, 100);
    // Over a selection ("b"), committed long after it started.
    d.set_selection(Selection::new(1, 2));
    let at = d.compose_start(300);
    assert_eq!((at, d.text()), (1, "a"));
    d.compose_commit(at, "\u{3042}", 5_000);
    assert_eq!(d.text(), "a\u{3042}");
    typed(&mut d, "c", 5_100, 100);
    assert!(d.undo());
    assert_eq!(
        d.text(),
        "a\u{3042}",
        "typing after it is a step of its own"
    );
    assert!(d.undo());
    assert_eq!(
        d.text(),
        "ab",
        "the composition and what it replaced, one step"
    );
    assert_eq!(d.selection(), Selection::new(1, 2));
    assert!(d.undo());
    assert_eq!(d.text(), "");
}

#[test]
fn a_composition_right_after_typing_is_not_merged_into_it() {
    let mut d = Draft::open("");
    typed(&mut d, "ab", 0, 100);
    let at = d.compose_start(250);
    d.compose_commit(at, "\u{00e9}", 300);
    assert!(d.undo());
    assert_eq!(d.text(), "ab");
    assert!(d.undo());
    assert_eq!(d.text(), "");
}

#[test]
fn a_pause_of_one_second_ends_the_run() {
    let mut d = Draft::open("");
    typed(&mut d, "ab", 0, 100);
    typed(&mut d, "cd", 1_200, 100);
    assert!(d.undo());
    assert_eq!(d.text(), "ab");
    assert!(d.undo());
    assert_eq!(d.text(), "");
}

#[test]
fn a_caret_jump_ends_the_run() {
    let mut d = Draft::open("x");
    d.set_selection(Selection::caret(1));
    typed(&mut d, "ab", 0, 100);
    d.set_selection(Selection::caret(0));
    typed(&mut d, "cd", 300, 100);
    assert_eq!(d.text(), "cdxab");
    assert!(d.undo());
    assert_eq!(d.text(), "xab");
    assert_eq!(d.selection(), Selection::caret(0));
}

#[test]
fn a_change_of_kind_ends_the_run() {
    let mut d = Draft::open("");
    typed(&mut d, "abc", 0, 100);
    d.backspace(400);
    d.backspace(500);
    typed(&mut d, "x", 600, 100);
    assert_eq!(d.text(), "ax");
    assert!(d.undo());
    assert_eq!(d.text(), "a");
    assert!(d.undo(), "the two backspaces are one step");
    assert_eq!(d.text(), "abc");
    assert!(d.undo());
    assert_eq!(d.text(), "");
}

#[test]
fn every_command_is_a_step_of_its_own() {
    let mut d = Draft::open("");
    typed(&mut d, "plan", 0, 100);
    d.set_selection(Selection::new(0, 4));
    assert!(matches!(
        d.command(Command::Mark(Mark::Bold), 450),
        KeyResult::Changed(_)
    ));
    assert!(matches!(
        d.command(Command::Heading(2), 500),
        KeyResult::Changed(_)
    ));
    assert_eq!(d.text(), "## **plan**");
    assert!(d.undo());
    assert_eq!(d.text(), "**plan**");
    assert!(d.undo());
    assert_eq!(d.text(), "plan");
    assert_eq!(d.selection(), Selection::new(0, 4));
    // Typing right after a command does not join it.
    d.set_selection(Selection::caret(4));
    d.command(Command::Enter, 600);
    typed(&mut d, "next", 650, 50);
    assert!(d.undo());
    assert_eq!(d.text(), "plan\n\n");
}

#[test]
fn wrap_on_type_is_a_step_of_its_own() {
    let mut d = Draft::open("a b");
    d.set_selection(Selection::caret(3));
    typed(&mut d, "c", 0, 100);
    d.set_selection(Selection::new(0, 1));
    d.type_text("*", 150);
    assert_eq!(d.text(), "*a* bc");
    assert!(d.undo());
    assert_eq!(d.text(), "a bc");
}

#[test]
fn a_new_edit_clears_the_redo() {
    let mut d = Draft::open("");
    typed(&mut d, "a", 0, 100);
    d.undo();
    typed(&mut d, "b", 5_000, 100);
    assert!(!d.redo());
    assert_eq!(d.text(), "b");
}

#[test]
fn history_keeps_500_steps() {
    let mut d = Draft::open("");
    for i in 0..(MAX_STEPS + 20) {
        d.command(Command::Enter, i as u64 * 10);
    }
    let mut undone = 0;
    while d.undo() {
        undone += 1;
    }
    assert_eq!(undone, MAX_STEPS);
    assert_eq!(d.text().len(), 20, "the oldest steps are forgotten");
}

#[test]
fn saving_writes_nothing_without_a_change() {
    let text = "# Plan\r\n\r\n- [ ] Ship\r\n";
    let mut d = Draft::open(text);
    assert_eq!(d.save(), None);
    d.set_selection(Selection::caret(3));
    typed(&mut d, "x", 0, 100);
    assert_eq!(d.save(), Some("# Pxlan\r\n\r\n- [ ] Ship\r\n"));
    d.undo();
    assert_eq!(d.save(), None, "back to the opened bytes");
}

#[test]
fn the_dominant_line_ending_is_used_for_new_lines() {
    let mut d = Draft::open("a\r\nb\r\n- c");
    d.set_selection(Selection::caret(d.text().len()));
    d.command(Command::Enter, 0);
    assert_eq!(d.text(), "a\r\nb\r\n- c\r\n- ");
    d.paste(
        Clipboard {
            plain: Some("one\ntwo"),
            html: None,
        },
        false,
        10,
    );
    assert_eq!(d.text(), "a\r\nb\r\n- c\r\n- one\r\ntwo");
}

#[test]
fn a_paste_is_one_step_and_reports_dropped_images() {
    let mut d = Draft::open("Note: ");
    d.set_selection(Selection::caret(6));
    let out = d.paste(
        Clipboard {
            plain: Some("Hello Alexandre"),
            html: Some("<p>Hello <b>Alexandre</b><img src=\"https://e.com/a.png\"></p>"),
        },
        false,
        0,
    );
    assert!(out.images_dropped);
    assert_eq!(d.text(), "Note: Hello **Alexandre**");
    assert_eq!(d.selection(), Selection::caret(d.text().len()));
    d.undo();
    assert_eq!(d.text(), "Note: ");
}

#[test]
fn paste_rules() {
    let paste = |text: &str, sel: Selection, plain: &str, html: Option<&str>, plain_only: bool| {
        let mut d = Draft::open(text);
        d.set_selection(sel);
        d.paste(
            Clipboard {
                plain: Some(plain),
                html,
            },
            plain_only,
            0,
        );
        d.text().to_string()
    };
    let html = Some("<p><b>bold</b></p>");
    // Mod+Shift+V: the plain text as is.
    assert_eq!(paste("", Selection::caret(0), "**x**", html, true), "**x**");
    // A URL over a selection: a link.
    assert_eq!(
        paste(
            "see docs",
            Selection::new(4, 8),
            "https://acta.example/d",
            None,
            false
        ),
        "see [docs](https://acta.example/d)"
    );
    // Markdown pasted as plain text stays Markdown.
    assert_eq!(
        paste("", Selection::caret(0), "- a\n- b", None, false),
        "- a\n- b"
    );
    // Inside code, inline code and tables: plain text.
    assert_eq!(
        paste("```\n\n```", Selection::caret(4), "x", html, false),
        "```\nx\n```"
    );
    assert_eq!(
        paste("`ab`", Selection::caret(2), "x", html, false),
        "`axb`"
    );
    assert_eq!(
        paste(
            "| a |\n|---|\n| b |",
            Selection::caret(15),
            "1\n2",
            html,
            false
        ),
        "| a |\n|---|\n| b1 2 |"
    );
    // HTML elsewhere: converted.
    assert_eq!(
        paste("", Selection::caret(0), "bold", html, false),
        "**bold**"
    );
}

#[test]
fn a_task_toggle_through_the_draft_is_one_byte_and_one_step() {
    let mut d = Draft::open("- [ ] Ship the installer\n");
    let KeyResult::Changed(c) = d.command(Command::ToggleTask(8), 0) else {
        panic!("no toggle");
    };
    assert_eq!(c.edit.range.len(), 1);
    assert_eq!(d.text(), "- [x] Ship the installer\n");
    d.undo();
    assert_eq!(d.save(), None);
}

#[test]
fn list_and_tab_keys_through_the_draft() {
    let mut d = Draft::open("one\ntwo");
    d.set_selection(Selection::new(0, 7));
    d.command(Command::List(ListKind::Bulleted), 0);
    assert_eq!(d.text(), "- one\n- two");
    d.set_selection(Selection::caret(d.text().len()));
    assert!(matches!(
        d.command(Command::Indent, 10),
        KeyResult::Changed(_)
    ));
    assert_eq!(d.text(), "- one\n  - two");
    assert!(matches!(
        d.command(Command::Outdent, 20),
        KeyResult::Changed(_)
    ));
    assert_eq!(d.text(), "- one\n- two");
    assert_eq!(d.command(Command::Outdent, 30), KeyResult::Consumed);
    d.set_selection(Selection::caret(0));
    assert_eq!(d.command(Command::Indent, 40), KeyResult::Consumed);
    assert!(d.undo());
    assert_eq!(d.text(), "- one\n  - two");
}

#[test]
fn the_link_and_formats_around_the_selection() {
    let mut d = Draft::open(
        "See **[ADR 0003](https://example.org/adr-3 \"t\")** and <https://e.org>.\n\n- [ ] Alexandre\n",
    );
    d.set_selection(Selection::caret(10));
    assert_eq!(d.link_at().as_deref(), Some("https://example.org/adr-3"));
    let f = d.formats();
    assert!(f.bold && f.link && !f.italic);
    let at = d.text().find("e.org>").unwrap();
    d.set_selection(Selection::caret(at));
    assert_eq!(d.link_at().as_deref(), Some("https://e.org"));
    let at = d.text().find("Alexandre").unwrap();
    d.set_selection(Selection::new(at, at + 4));
    let f = d.formats();
    assert!(f.tasks && !f.bullets && !f.bold);
    assert_eq!(d.link_at(), None);
}

/// `text` with the caret at `^` after a typed `/query`; `item` chosen, then
/// undone. In what it writes, `^` is the caret, or both ends of the
/// selection.
fn chosen(text: &str, item: SlashItem) -> String {
    let at = text.find('^').expect("a caret");
    let typed = text.replace('^', "");
    let mut d = Draft::open(typed.clone());
    d.set_selection(Selection::caret(at));
    let slash = typed[..at].rfind('/').expect("a slash");
    d.command(Command::Slash { slash, item }, 0);
    let sel = d.selection().range();
    let mut out = d.text().to_string();
    if !sel.is_empty() {
        out.insert(sel.end, '^');
    }
    out.insert(sel.start, '^');
    assert!(d.undo());
    assert_eq!(d.text(), typed, "one step");
    assert_eq!(d.selection(), Selection::caret(at));
    assert!(!d.undo());
    out
}

#[test]
fn the_slash_menu_formats_the_line_of_its_slash() {
    use SlashItem::*;
    assert_eq!(chosen("/h^", Heading(1)), "# ^");
    assert_eq!(chosen("Plan /^", Heading(2)), "## Plan ^");
    assert_eq!(chosen("## Plan /te^", Heading(0)), "Plan ^");
    assert_eq!(chosen("- one /te^", Heading(0)), "one ^");
    assert_eq!(chosen("/b^", List(ListKind::Bulleted)), "- ^");
    assert_eq!(chosen("/^", List(ListKind::Numbered)), "1. ^");
    assert_eq!(chosen("- /^", List(ListKind::Task)), "- [ ] ^");
    assert_eq!(chosen("a\n\n/q^\n\nb", Quote), "a\n\n> ^\n\nb");
    assert_eq!(chosen("- one /^", Heading(1)), "- # one ^");
}

#[test]
fn the_slash_menu_inserts_blocks_on_an_empty_line_or_after_the_block() {
    use SlashItem::*;
    assert_eq!(chosen("/co^", Code), "```\n^\n```");
    assert_eq!(chosen("a\n/^\nb", Code), "a\n\n```\n^\n```\n\nb");
    assert_eq!(chosen("a\n\n/^\n\nb", Code), "a\n\n```\n^\n```\n\nb");
    assert_eq!(chosen("a /^\n\nb", Code), "a \n\n```\n^\n```\n\nb");
    assert_eq!(chosen("# a /^\nb", Divider), "# a \n\n---\n\n^\n\nb");
    assert_eq!(chosen("/^", Divider), "---\n\n^");
    assert_eq!(
        chosen("/ta^", Table("Colonne".into())),
        "| ^Colonne^ | Colonne | Colonne |\n| --- | --- | --- |\n|  |  |  |\n|  |  |  |"
    );
    // Never inside a list, a quote or a table.
    assert_eq!(
        chosen("- a /^\n- b\n\nc", Divider),
        "- a \n- b\n\n---\n\n^\n\nc"
    );
    assert_eq!(chosen("> a\n> /^\n", Code), "> a\n> \n\n```\n^\n```\n");
    assert_eq!(
        chosen("| a |\n| --- |\n| /^ |\n", Divider),
        "| a |\n| --- |\n|  |\n\n---\n\n^\n"
    );
    assert_eq!(chosen("- /^", Code), "- \n\n```\n^\n```");
    assert_eq!(
        chosen("- a\n\n/^\n\n- b", Code),
        "- a\n\n\n\n- b\n\n```\n^\n```"
    );
    // The text's own line ending.
    assert_eq!(chosen("a\r\n\r\n/^", Code), "a\r\n\r\n```\r\n^\r\n```");
}

#[test]
fn the_slash_menu_opens_only_where_a_block_may_start() {
    let opens = |text: &str| {
        let mut d = Draft::open(text);
        d.set_selection(Selection::caret(text.len()));
        d.type_text("/", 0);
        d.slash_opens()
    };
    for text in ["", "a ", "a\n", "- ", "> ", "a\t"] {
        assert!(opens(text), "{text:?}");
    }
    for text in ["a", "https:/", "```\n", "    code ", "/"] {
        assert!(!opens(text), "{text:?}");
    }
    let mut d = Draft::open("a `b ` c");
    d.set_selection(Selection::caret(5));
    d.type_text("/", 0);
    assert!(!d.slash_opens());

    use acta_editor::commands::slash_query;
    let query = |text: &str| {
        let end = Selection::caret(text.len());
        slash_query(text, 0, end).map(str::to_string)
    };
    assert_eq!(query("/"), Some(String::new()));
    assert_eq!(query("/co"), Some("co".into()));
    for text in ["/src/", "/a.b", "/a\\", "/a b"] {
        assert_eq!(query(text), None, "{text}");
    }
    assert_eq!(slash_query("/co", 0, Selection::new(0, 3)), None);
}
