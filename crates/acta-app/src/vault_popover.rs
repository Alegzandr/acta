//! The two popovers of an entry's page (components-vault.md 5, Secrets
//! region): the password generator and the field editor. Each is a view of
//! its own, 320 wide, anchored by the page. What they hold (a generated
//! value, a typed secret) goes with them: nothing is kept as a draft.

use acta_core::model::VaultEntryId;
use acta_core::vault::{
    CharSets, FieldNameProblem, GenStrength, Generator, SecretValue, Separator, VaultEntry,
    VaultKind, gen_strength,
};
use acta_ui::component::input::{Input, InputEvent, InputState};
use gpui::prelude::FluentBuilder as _;
use gpui::{
    AnyElement, App, AppContext as _, Context, Div, Entity, EventEmitter, FocusHandle, Focusable,
    InteractiveElement, IntoElement, KeyDownEvent, ParentElement, Render, Stateful,
    StatefulInteractiveElement, Styled, Subscription, Window, div,
};

use crate::i18n::{Arg, Key, Locale, text, tr};
use crate::icons::{Icon, icon};
use crate::settings;
use crate::theme::{RADIUS_LG, RADIUS_SM, Tokens};
use crate::type_scale;
use crate::ui::{self, Variant};
use crate::zoom::px;

/// Both popovers' width.
const WIDTH: f32 = 320.;
/// A field's name, at most.
const NAME_MAX: usize = acta_core::vault::FIELD_NAME_MAX;

/// The popover's box: `bg.overlay`, 1px border, padding 12.
fn frame(id: &'static str, t: &Tokens) -> Stateful<Div> {
    div()
        .id(id)
        .occlude()
        .w(px(WIDTH))
        .p(px(12.))
        .flex()
        .flex_col()
        .gap(px(12.))
        .rounded(px(RADIUS_LG))
        .border(px(1.))
        .border_color(t.border_default)
        .bg(t.bg_overlay)
        .shadow(vec![t.shadow_overlay()])
}

fn buttons(right: Vec<AnyElement>) -> Div {
    let mut right = right;
    // The confirming action is last, first on Windows (platform order).
    if cfg!(windows) {
        right.reverse();
    }
    div()
        .flex()
        .flex_row()
        .justify_end()
        .gap(px(8.))
        .children(right)
}

// ---- the generator ----

pub enum GeneratorEvent {
    /// "Use": the page takes the value ([`GeneratorView::take`]).
    Use,
    /// A new value was asked: a use of the vault.
    Used,
    Close,
}

pub struct GeneratorView {
    options: Generator,
    value: Option<SecretValue>,
    separator_open: bool,
    /// The menus that fade out.
    fades: crate::fade::Fades,
    separator_anchor: crate::menu::AnchorBounds,
    focus: FocusHandle,
}

impl EventEmitter<GeneratorEvent> for GeneratorView {}

impl Focusable for GeneratorView {
    fn focus_handle(&self, _: &App) -> FocusHandle {
        self.focus.clone()
    }
}

/// `sets` with set `i` (of [`set_labels`]) turned over; the last one
/// chosen stays.
fn toggled(sets: CharSets, i: usize) -> CharSets {
    let mut out = sets;
    match i {
        0 => out.upper = !out.upper,
        1 => out.lower = !out.lower,
        2 => out.digits = !out.digits,
        _ => out.symbols = !out.symbols,
    }
    if out.upper || out.lower || out.digits || out.symbols {
        out
    } else {
        sets
    }
}

fn set_states(sets: CharSets) -> [bool; 4] {
    [sets.upper, sets.lower, sets.digits, sets.symbols]
}

const SEPARATORS: [Separator; 3] = [Separator::Hyphen, Separator::Dot, Separator::Space];

fn separator_label(s: Separator, locale: Locale) -> String {
    match s {
        Separator::Hyphen => "-".into(),
        Separator::Dot => ".".into(),
        Separator::Space => text(locale, Key::VaultGenSpace),
    }
}

impl GeneratorView {
    pub fn new(window: &mut Window, cx: &mut Context<Self>) -> Self {
        let focus = cx.focus_handle();
        window.focus(&focus, cx);
        let options = settings::current(cx).vault_generator;
        Self {
            options,
            value: options.generate().ok(),
            separator_open: false,
            fades: Default::default(),
            separator_anchor: Default::default(),
            focus,
        }
    }

    /// The value on show, once "Use" was pressed.
    pub fn take(&mut self) -> Option<SecretValue> {
        self.value.take()
    }

    /// Every change of an option generates a new value, and is remembered.
    fn set(&mut self, options: Generator, cx: &mut Context<Self>) {
        self.options = options.clamped();
        let kept = self.options;
        settings::change(cx, |p| p.vault_generator = kept);
        self.another(cx);
    }

    fn another(&mut self, cx: &mut Context<Self>) {
        self.value = self.options.generate().ok();
        cx.emit(GeneratorEvent::Used);
        cx.notify();
    }

    fn step(&mut self, by: isize, cx: &mut Context<Self>) {
        let options = match self.options {
            Generator::Chars { length, sets } => Generator::Chars {
                length: length.saturating_add_signed(by),
                sets,
            },
            Generator::Words { words, separator } => Generator::Words {
                words: words.saturating_add_signed(by),
                separator,
            },
        };
        self.set(options, cx);
    }

    fn row(label: Key, control: impl IntoElement, locale: Locale, t: &Tokens) -> Div {
        div()
            .h(px(28.))
            .flex()
            .flex_row()
            .items_center()
            .justify_between()
            .gap(px(12.))
            .child(
                type_scale::UI
                    .el()
                    .text_color(t.text_primary)
                    .child(text(locale, label)),
            )
            .child(control)
    }

    /// "[- 24 +]".
    fn stepper(&self, n: usize, min: usize, max: usize, t: &Tokens, cx: &mut Context<Self>) -> Div {
        let side = |id: &'static str, glyph, off: bool, by: isize, cx: &mut Context<Self>| {
            ui::ghost_icon_button(id, glyph, 24., false, off, true, t).when(!off, |b| {
                b.on_click(cx.listener(move |g, _, _, cx| g.step(by, cx)))
            })
        };
        div()
            .flex()
            .flex_row()
            .items_center()
            .gap(px(4.))
            .child(side("vault-gen-down", Icon::Minus, n <= min, -1, cx))
            .child(
                type_scale::UI
                    .el()
                    .min_w(px(28.))
                    .flex()
                    .justify_center()
                    .font_features(type_scale::tabular())
                    .text_color(t.text_primary)
                    .child(n.to_string()),
            )
            .child(side("vault-gen-up", Icon::Plus, n >= max, 1, cx))
    }

    fn sets(
        &self,
        length: usize,
        sets: CharSets,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> Div {
        let labels = [
            "A-Z".to_owned(),
            "a-z".to_owned(),
            "0-9".to_owned(),
            text(locale, Key::VaultGenSymbols),
        ];
        let states = set_states(sets);
        let last = states.iter().filter(|on| **on).count() == 1;
        let mut grid = div().flex().flex_row().flex_wrap().gap_y(px(4.));
        for (i, (label, on)) in labels.into_iter().zip(states).enumerate() {
            // At least one set stays checked.
            let off = on && last;
            grid = grid.child(div().w(gpui::relative(0.5)).flex().child(
                check_row(("vault-gen-set", i), on, off, label, t).when(!off, |d| {
                    d.on_click(cx.listener(move |g, _, _, cx| {
                        g.set(
                            Generator::Chars {
                                length,
                                sets: toggled(sets, i),
                            },
                            cx,
                        )
                    }))
                }),
            ));
        }
        grid
    }

    fn separator(
        &self,
        words: usize,
        current: Separator,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> Div {
        let menu = self.separator_open.then(|| {
            let mut panel = crate::menu::panel("vault-gen-separators", t).on_mouse_down_out(
                cx.listener(|g, _, _, cx| {
                    g.separator_open = false;
                    cx.notify();
                }),
            );
            for (i, s) in SEPARATORS.into_iter().enumerate() {
                panel = panel.child(
                    crate::menu::item(
                        ("vault-gen-separator", i),
                        None,
                        separator_label(s, locale),
                        (s == current).then(|| crate::menu::check(t)),
                        false,
                        t,
                    )
                    .on_click(cx.listener(move |g, _, _, cx| {
                        g.separator_open = false;
                        g.set(
                            Generator::Words {
                                words,
                                separator: s,
                            },
                            cx,
                        );
                    })),
                );
            }
            panel
        });
        let menu = menu.and_then(|m| {
            self.separator_anchor
                .below_at(m, crate::menu::Align::End, 3)
        });
        div()
            .child(
                ui::ghost_value("vault-gen-separator-control", t)
                    .relative()
                    .child(separator_label(current, locale))
                    .child(icon(Icon::ChevronDown, 14., t.text_tertiary))
                    .child(self.separator_anchor.measure())
                    .on_click(cx.listener(|g, _, _, cx| {
                        g.separator_open = !g.separator_open;
                        cx.notify();
                    })),
            )
            .children(menu)
    }
}

/// A checkbox and its label, a button of 24.
fn check_row(
    id: impl Into<gpui::ElementId>,
    on: bool,
    disabled: bool,
    label: String,
    t: &Tokens,
) -> Stateful<Div> {
    ui::focusable(type_scale::UI.el().id(id.into()), t, false)
        .flex()
        .flex_row()
        .items_center()
        .gap(px(8.))
        .h(px(24.))
        .pr(px(4.))
        .rounded(px(RADIUS_SM))
        .text_color(if disabled {
            t.text_disabled
        } else {
            t.text_primary
        })
        .child(ui::checkbox(on, t).when(disabled, |d| d.opacity(0.5)))
        .child(label)
}

impl Render for GeneratorView {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        crate::fade::with_menus(self, window, cx, Self::draw)
    }
}

crate::fading_menus!(GeneratorView { 0: separator_open @ separator_anchor });

impl GeneratorView {
    fn draw(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        use acta_core::vault::{LENGTH_MAX, LENGTH_MIN, WORDS_MAX, WORDS_MIN};
        let t = cx.global::<Tokens>().clone();
        let locale = settings::locale(cx);
        let words_mode = matches!(self.options, Generator::Words { .. });
        let mode = ui::segmented(&t)
            .child(
                ui::segment(
                    "vault-gen-chars",
                    text(locale, Key::VaultGenChars),
                    !words_mode,
                    &t,
                )
                .on_click(cx.listener(|g, _, _, cx| {
                    if matches!(g.options, Generator::Words { .. }) {
                        g.set(Generator::default(), cx)
                    }
                })),
            )
            .child(
                ui::segment(
                    "vault-gen-words",
                    text(locale, Key::VaultGenWords),
                    words_mode,
                    &t,
                )
                .on_click(cx.listener(|g, _, _, cx| {
                    if matches!(g.options, Generator::Chars { .. }) {
                        g.set(
                            Generator::Words {
                                words: acta_core::vault::WORDS_DEFAULT,
                                separator: Separator::default(),
                            },
                            cx,
                        )
                    }
                })),
            );
        let options = match self.options {
            Generator::Chars { length, sets } => div()
                .flex()
                .flex_col()
                .gap(px(8.))
                .child(Self::row(
                    Key::VaultGenLength,
                    self.stepper(length, LENGTH_MIN, LENGTH_MAX, &t, cx),
                    locale,
                    &t,
                ))
                .child(self.sets(length, sets, locale, &t, cx)),
            Generator::Words { words, separator } => div()
                .flex()
                .flex_col()
                .gap(px(8.))
                .child(Self::row(
                    Key::VaultGenWords,
                    self.stepper(words, WORDS_MIN, WORDS_MAX, &t, cx),
                    locale,
                    &t,
                ))
                .child(Self::row(
                    Key::VaultGenSeparator,
                    self.separator(words, separator, locale, &t, cx),
                    locale,
                    &t,
                )),
        };
        let bits = self.options.bits();
        let strength = text(
            locale,
            match gen_strength(bits) {
                GenStrength::Weak => Key::VaultGenWeak,
                GenStrength::Fair => Key::VaultGenFair,
                GenStrength::Strong => Key::VaultGenStrong,
            },
        );
        let rounded = ((bits / 10.).round() * 10.) as u64;
        let preview = div()
            .flex()
            .flex_col()
            .gap(px(4.))
            .child(
                type_scale::CODE
                    .el()
                    .w_full()
                    .whitespace_normal()
                    .text_color(t.text_primary)
                    .children(self.value.as_ref().map(|v| v.expose().to_owned())),
            )
            .child(type_scale::SMALL.el().text_color(t.text_tertiary).child(tr(
                locale,
                Key::VaultGenStrength,
                &[
                    ("strength", Arg::Text(&strength)),
                    ("bits", Arg::Count(rounded)),
                ],
            )));
        frame("vault-generator", &t)
            .track_focus(&self.focus)
            .on_mouse_down_out(cx.listener(|g, _, _, cx| {
                // The separator's menu is drawn outside the box.
                if !g.separator_open {
                    cx.emit(GeneratorEvent::Close)
                }
            }))
            .on_key_down(cx.listener(|g, event: &KeyDownEvent, _, cx| {
                let k = &event.keystroke;
                match k.key.as_str() {
                    "escape" if g.separator_open => {
                        g.separator_open = false;
                        cx.notify();
                    }
                    "escape" => cx.emit(GeneratorEvent::Close),
                    "r" if k.modifiers.secondary(cx) => g.another(cx),
                    _ => return,
                }
                cx.stop_propagation();
            }))
            .child(mode)
            .child(options)
            .child(preview)
            .child(buttons(vec![
                ui::button_icon(
                    "vault-gen-another",
                    Icon::RotateCw,
                    text(locale, Key::VaultGenAnother),
                    Variant::Ghost,
                    false,
                    &t,
                )
                .on_click(cx.listener(|g, _, _, cx| g.another(cx)))
                .into_any_element(),
                ui::button(
                    "vault-gen-use",
                    text(locale, Key::VaultGenUse),
                    Variant::Primary,
                    false,
                    &t,
                )
                .on_click(cx.listener(|_, _, _, cx| cx.emit(GeneratorEvent::Use)))
                .into_any_element(),
            ]))
    }
}

// ---- the field editor ----

/// What the field editor does.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum FieldEdit {
    /// A new field, secret or not to begin with.
    Add { secret: bool },
    /// "Rename field..." (or variable), by the field's uuid.
    Rename(String),
}

pub enum FieldEditorEvent {
    /// The page writes what the editor holds.
    Save,
    /// The person types: a use of the vault.
    Used,
    Close,
}

pub struct FieldEditor {
    pub entry: VaultEntryId,
    pub edit: FieldEdit,
    pub secret: bool,
    /// A variable: always secret, nothing to choose. The "Field" chip of
    /// the same entry adds a field that may be public.
    variable: bool,
    name: Entity<InputState>,
    value: Entity<InputState>,
    /// The entry as the page last read it, to check the name against.
    known: VaultEntry,
    unlocked: bool,
    _subs: Vec<Subscription>,
}

impl EventEmitter<FieldEditorEvent> for FieldEditor {}

impl Focusable for FieldEditor {
    fn focus_handle(&self, cx: &App) -> FocusHandle {
        self.name.read(cx).focus_handle(cx)
    }
}

impl FieldEditor {
    pub fn new(
        entry: &VaultEntry,
        edit: FieldEdit,
        unlocked: bool,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        let locale = settings::locale(cx);
        let env = entry.kind == VaultKind::EnvVars;
        let (secret, current) = match &edit {
            FieldEdit::Add { secret } => (*secret, String::new()),
            FieldEdit::Rename(uuid) => entry
                .fields
                .iter()
                .find(|f| &f.uuid == uuid)
                .map(|f| (f.secret, f.name.clone()))
                .unwrap_or_default(),
        };
        let name = cx.new(|cx| {
            let s = InputState::new(window, cx).default_value(current);
            if env {
                s
            } else {
                s.placeholder(text(locale, Key::VaultFieldNamePlaceholder))
            }
        });
        let value = cx.new(|cx| InputState::new(window, cx).masked(secret));
        name.update(cx, |s, cx| {
            s.focus(window, cx);
            s.select_all(window, cx);
        });
        let on_event = |f: &mut Self,
                        _: &Entity<InputState>,
                        event: &InputEvent,
                        _: &mut Window,
                        cx: &mut Context<Self>| match event {
            InputEvent::PressEnter { .. } => f.save(cx),
            InputEvent::Change => {
                cx.emit(FieldEditorEvent::Used);
                cx.notify();
            }
            _ => {}
        };
        let subs = vec![
            cx.subscribe_in(&name, window, on_event),
            cx.subscribe_in(&value, window, on_event),
        ];
        Self {
            entry: entry.id,
            edit,
            secret,
            variable: env && secret,
            name,
            value,
            known: entry.clone(),
            unlocked,
            _subs: subs,
        }
    }

    /// Whether the person chooses between public and secret.
    pub fn offers_secret(&self) -> bool {
        matches!(self.edit, FieldEdit::Add { .. }) && !self.variable
    }

    #[cfg(test)]
    pub fn dev_type(&self, name: &str, value: &str, window: &mut Window, cx: &mut App) {
        for (input, text) in [(&self.name, name), (&self.value, value)] {
            input.update(cx, |s, cx| s.set_value(text.to_owned(), window, cx));
        }
    }

    /// It holds a value to seal, which a lock takes with it.
    pub fn holds_secret(&self) -> bool {
        self.secret && matches!(self.edit, FieldEdit::Add { .. })
    }

    pub fn set_unlocked(&mut self, unlocked: bool, cx: &mut Context<Self>) {
        self.unlocked = unlocked;
        cx.notify();
    }

    /// The name as it will be stored.
    pub fn name(&self, cx: &App) -> String {
        self.name.read(cx).value().trim().to_owned()
    }

    pub fn value(&self, cx: &App) -> SecretValue {
        SecretValue::new(self.value.read(cx).value().to_string())
    }

    /// Why the typed name cannot be used, to say under it.
    fn problem(&self, locale: Locale, cx: &App) -> Option<String> {
        let name = self.name(cx);
        if name.is_empty() {
            return None;
        }
        let renamed = match &self.edit {
            FieldEdit::Rename(uuid) => Some(uuid.as_str()),
            FieldEdit::Add { .. } => None,
        };
        let (key, name) = match self.known.check_field_name(&name, renamed).err()? {
            FieldNameProblem::Builtin(n) => (Key::VaultFieldNameBuiltin, n),
            FieldNameProblem::Taken(n) => (Key::VaultFieldNameTaken, n),
        };
        Some(tr(locale, key, &[("ref", Arg::Text(&name))]))
    }

    fn ready(&self, cx: &App) -> bool {
        let name = self.name(cx);
        let too_long = |s: &str, max| s.chars().count() > max;
        !name.is_empty()
            && !too_long(&name, NAME_MAX)
            && self.problem(Locale::En, cx).is_none()
            && (self.secret
                || !too_long(
                    self.value.read(cx).value().trim(),
                    acta_core::vault::FIELD_VALUE_MAX,
                ))
    }

    fn save(&mut self, cx: &mut Context<Self>) {
        if self.ready(cx) {
            cx.emit(FieldEditorEvent::Save);
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn input(
        &self,
        label: Key,
        input: &Entity<InputState>,
        invalid: bool,
        mask: bool,
        locale: Locale,
        window: &Window,
        t: &Tokens,
        cx: &App,
    ) -> Div {
        let focused = input.read(cx).focus_handle(cx).is_focused(window);
        let mut field = Input::new(input)
            .appearance(false)
            .px(px(0.))
            .text_size(px(type_scale::UI.size()));
        if mask {
            field = field.mask_toggle();
        }
        div()
            .flex()
            .flex_col()
            .gap(px(4.))
            .child(
                type_scale::SMALL
                    .el()
                    .text_color(t.text_secondary)
                    .child(text(locale, label)),
            )
            .child(
                div()
                    .h(px(28.))
                    .px(px(if focused || invalid { 7. } else { 8. }))
                    .flex()
                    .items_center()
                    .rounded(px(RADIUS_SM))
                    .bg(t.bg_raised)
                    .map(|d| {
                        if invalid {
                            d.border_2().border_color(t.danger)
                        } else if focused {
                            d.border_2().border_color(t.focus_ring)
                        } else {
                            d.border_1().border_color(t.border_strong)
                        }
                    })
                    .child(field),
            )
    }
}

impl Render for FieldEditor {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let t = cx.global::<Tokens>().clone();
        let locale = settings::locale(cx);
        let problem = self.problem(locale, cx);
        let ready = self.ready(cx);
        let adding = matches!(self.edit, FieldEdit::Add { .. });
        let choose = self.offers_secret();
        let confirm = match (&self.edit, self.secret && !self.unlocked) {
            (FieldEdit::Rename(_), _) => Key::CommonSave,
            (_, true) => Key::VaultFieldAddUnlock,
            (_, false) if self.variable => Key::VaultEnvAdd,
            (_, false) => Key::VaultFieldAdd,
        };
        let secret = self.secret;
        frame("vault-field-editor", &t)
            .on_mouse_down_out(cx.listener(|_, _, _, cx| cx.emit(FieldEditorEvent::Close)))
            .on_key_down(cx.listener(|_, event: &KeyDownEvent, _, cx| {
                if event.keystroke.key == "escape" {
                    cx.emit(FieldEditorEvent::Close);
                    cx.stop_propagation();
                }
            }))
            .child(
                self.input(
                    Key::VaultFieldName,
                    &self.name,
                    problem.is_some(),
                    false,
                    locale,
                    window,
                    &t,
                    cx,
                )
                .children(problem.map(|p| {
                    type_scale::SMALL
                        .el()
                        .flex()
                        .flex_row()
                        .gap(px(4.))
                        .text_color(t.danger)
                        .child(icon(Icon::TriangleAlert, 14., t.danger))
                        .child(div().flex_1().min_w_0().child(p))
                })),
            )
            .when(adding, |d| {
                d.child(self.input(
                    Key::VaultFieldValue,
                    &self.value,
                    false,
                    secret,
                    locale,
                    window,
                    &t,
                    cx,
                ))
            })
            .when(choose, |d| {
                d.child(
                    div().flex().child(
                        check_row(
                            "vault-field-secret",
                            secret,
                            false,
                            text(locale, Key::VaultFieldSecretBox),
                            &t,
                        )
                        .on_click(cx.listener(|f, _, window, cx| {
                            f.secret = !f.secret;
                            let masked = f.secret;
                            f.value.update(cx, |s, cx| s.set_masked(masked, window, cx));
                            cx.notify();
                        })),
                    ),
                )
            })
            .child(buttons(vec![
                ui::button(
                    "vault-field-cancel",
                    text(locale, Key::CommonCancel),
                    Variant::Ghost,
                    false,
                    &t,
                )
                .on_click(cx.listener(|_, _, _, cx| cx.emit(FieldEditorEvent::Close)))
                .into_any_element(),
                ui::button(
                    "vault-field-save",
                    text(locale, confirm),
                    Variant::Primary,
                    !ready,
                    &t,
                )
                .when(ready, |b| b.on_click(cx.listener(|f, _, _, cx| f.save(cx))))
                .into_any_element(),
            ]))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_last_character_set_stays_chosen() {
        let mut sets = CharSets::default();
        for i in 0..3 {
            sets = toggled(sets, i);
        }
        assert_eq!(set_states(sets), [false, false, false, true]);
        assert_eq!(toggled(sets, 3), sets);
        assert_eq!(set_states(toggled(sets, 0)), [true, false, false, true]);
    }
}
