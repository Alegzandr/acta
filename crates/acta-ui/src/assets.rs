//! The SVGs the kept components draw (Lucide, ISC, and five GPUI Kit icons;
//! see `assets/icons/LICENSE-LUCIDE` and `NOTICE`), embedded in the binary.

use std::borrow::Cow;

use gpui::{AssetSource, Result, SharedString};

macro_rules! icons {
    ($($stem:literal),* $(,)?) => {
        const ICONS: &[(&str, &[u8])] = &[
            $((
                concat!("icons/", $stem, ".svg"),
                include_bytes!(concat!("../assets/icons/", $stem, ".svg")),
            )),*
        ];
    };
}

icons!(
    "asterisk",
    "case-sensitive",
    "check",
    "chevron-down",
    "chevron-left",
    "chevron-right",
    "circle-check",
    "circle-x",
    "close",
    "copy",
    "external-link",
    "eye",
    "eye-off",
    "github",
    "inbox",
    "info",
    "loader",
    "minus",
    "plus",
    "replace",
    "search",
    "triangle-alert",
    "window-close",
    "window-maximize",
    "window-minimize",
    "window-restore",
);

/// The asset source for the components' icons, the counterpart of
/// `gpui_kit::assets::Assets`: an unknown non-empty path is an error, an empty
/// one is `None`. Applications serve their own assets first and fall back to it.
#[derive(Clone, Copy, Debug, Default)]
pub struct Assets;

impl AssetSource for Assets {
    fn load(&self, path: &str) -> Result<Option<Cow<'static, [u8]>>> {
        if path.is_empty() {
            return Ok(None);
        }
        ICONS
            .iter()
            .find(|(name, _)| *name == path)
            .map(|(_, data)| Some(Cow::Borrowed(*data)))
            .ok_or_else(|| anyhow::anyhow!("could not find asset at path \"{path}\""))
    }

    fn list(&self, path: &str) -> Result<Vec<SharedString>> {
        Ok(ICONS
            .iter()
            .filter(|(name, _)| name.starts_with(path))
            .map(|(name, _)| SharedString::from(*name))
            .collect())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::component::{IconName, IconNamed as _};

    #[test]
    fn every_component_icon_is_served() {
        for icon in IconName::ALL {
            let path = icon.path();
            assert!(Assets.load(&path).unwrap().is_some(), "{path}");
        }
        assert_eq!(Assets.list("icons/").unwrap().len(), IconName::ALL.len());
    }

    #[test]
    fn unknown_paths_fail_and_empty_paths_are_none() {
        assert!(Assets.load("icons/nope.svg").is_err());
        assert!(Assets.load("").unwrap().is_none());
    }
}
