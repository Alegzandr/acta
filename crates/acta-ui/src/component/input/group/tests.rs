// Modified for Acta (ADR 0017): ported to gpui 0.3.0.
use super::*;
use crate::component::input::{InputState, TextareaState};
use gpui::{AppContext as _, TestAppContext};

#[test]
fn validation_takes_precedence_over_focus_and_remains_visible_when_disabled() {
    for mode in [
        crate::component::ThemeMode::Light,
        crate::component::ThemeMode::Dark,
    ] {
        let theme = crate::component::Theme {
            mode,
            ..Default::default()
        };
        let focused = GroupAppearance::new(&theme, true, false, false);
        assert_eq!(focused.border, theme.ring);
        assert_eq!(focused.ring, Some(theme.ring.opacity(0.5)));

        let disabled = GroupAppearance::new(&theme, true, true, false);
        assert_eq!(disabled.border, theme.input);
        assert_eq!(disabled.ring, None);

        for focused in [false, true] {
            for disabled in [false, true] {
                let invalid = GroupAppearance::new(&theme, focused, disabled, true);
                assert_eq!(invalid.border, theme.danger);
                assert_eq!(
                    invalid.ring,
                    Some(
                        theme
                            .danger
                            .opacity(if theme.is_dark() { 0.4 } else { 0.2 })
                    )
                );
            }
        }
    }
}

#[gpui::test]
fn test_input_group_builder(cx: &mut TestAppContext) {
    cx.update(crate::component::init);
    cx.add_window(|window, cx| {
        let input = cx.new(|cx| InputState::new(window, cx));
        let textarea = cx.new(|cx| TextareaState::new(window, cx));
        let group = InputGroup::new("group")
            .input(InputGroupInput::new(&input).aria_label("Replaced input"))
            .input(
                InputGroupTextarea::new(&textarea)
                    .aria_label("Message")
                    .readonly(true),
            )
            .disabled(true)
            .invalid(true)
            .small()
            .addon(
                InputGroupAddon::new("footer")
                    .align(InputGroupAddonAlignment::BlockEnd)
                    .child(InputGroupText::new().child("Help"))
                    .child(InputGroupButton::new("send").primary().label("Send")),
            );
        assert_eq!(
            group.control.as_ref().unwrap().state().entity_id(),
            textarea.entity_id()
        );
        assert!(group.disabled && group.invalid);
        assert_eq!(group.size, Size::Small);
        assert_eq!(group.addons[0].children.len(), 2);
        assert_eq!(
            group.addons[0].alignment,
            InputGroupAddonAlignment::BlockEnd
        );

        let button = InputGroupButton::new("icon")
            .icon(crate::component::IconName::Copy)
            .small();
        assert_eq!(button.size, Size::Small);
        assert!(button.button.is_icon_only());
        assert!(matches!(button.button.variant(), ButtonVariant::Ghost));
        gpui::Empty
    });
}
