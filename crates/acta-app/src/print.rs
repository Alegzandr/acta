//! "Print..." of a recovery key (components-vault.md 5, Create the vault):
//! the system's print dialog, then one page laid out in memory. Acta writes
//! nothing to a file: what the printer the person picked does with the page
//! is theirs.

/// Where a line of the page is written, in points from the top left of
/// what the printer reaches.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Spot {
    pub x: f32,
    pub y: f32,
    pub size: f32,
}

/// The heading's, the date's and the empty line's before the words.
const HEAD: usize = 3;
const COLUMNS: usize = 3;
const ROWS: usize = acta_core::vault::RECOVERY_WORDS / COLUMNS;
/// What the page takes at its full size: three columns, as the dialog
/// shows the words, so that it stands on a small or a turned sheet too.
const WIDTH: f32 = 345.;
const COLUMN: f32 = WIDTH / COLUMNS as f32;
const TOP: f32 = 58.;
const ROW: f32 = 22.;
const HEIGHT: f32 = TOP + ROWS as f32 * ROW;

/// The spot of line `line` of the key's text on a page of `width` by
/// `height`: an inch from its edges, less on a small one, and drawn smaller
/// where it would not fit. None when it could not be read there.
pub fn spot(line: usize, width: f32, height: f32) -> Option<Spot> {
    if !(width.is_finite() && height.is_finite()) {
        return None;
    }
    let margin = 72f32.min(width / 10.).min(height / 10.);
    let scale = ((width - 2. * margin) / WIDTH)
        .min((height - 2. * margin) / HEIGHT)
        .min(1.);
    if scale < 0.6 {
        return None;
    }
    let (x, y, size) = match line {
        0 => (0., 0., 18.),
        1 | 2 => (0., 26., 11.),
        _ => {
            let word = line - HEAD;
            let (row, column) = (word / COLUMNS, word % COLUMNS);
            (column as f32 * COLUMN, TOP + row as f32 * ROW, 13.)
        }
    };
    Some(Spot {
        x: margin + x * scale,
        y: margin + y * scale,
        size: size * scale,
    })
}

/// What became of the page.
#[cfg(windows)]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Printed {
    /// Handed whole to the printer.
    Done,
    Cancelled,
    Failed,
}

#[cfg(windows)]
pub use system::print;

#[cfg(windows)]
mod system {
    use super::{Printed, spot};
    use windows_sys::Win32::Foundation::{GlobalFree, HWND};
    use windows_sys::Win32::Graphics::Gdi::{
        CLEARTYPE_QUALITY, CLIP_DEFAULT_PRECIS, CreateFontW, DEFAULT_CHARSET, DeleteDC,
        DeleteObject, FW_NORMAL, FW_SEMIBOLD, GetDeviceCaps, HDC, HORZRES, LOGPIXELSX, LOGPIXELSY,
        OUT_DEFAULT_PRECIS, SelectObject, TextOutW, VERTRES,
    };
    use windows_sys::Win32::Storage::Xps::{
        AbortDoc, DOCINFOW, EndDoc, EndPage, StartDocW, StartPage,
    };
    use windows_sys::Win32::UI::Controls::Dialogs::{
        CommDlgExtendedError, PD_HIDEPRINTTOFILE, PD_NOPAGENUMS, PD_NOSELECTION, PD_RETURNDC,
        PD_USEDEVMODECOPIESANDCOLLATE, PRINTDLGW, PrintDlgW,
    };
    use zeroize::Zeroizing;

    fn wide(text: &str) -> Zeroizing<Vec<u16>> {
        // Sized once: growing would leave copies of a word behind.
        let mut out = Zeroizing::new(Vec::with_capacity(text.len() + 1));
        out.extend(text.encode_utf16());
        out.push(0);
        out
    }

    /// Asks for a printer over the window `owner`, then prints `text` on it: a
    /// first line as the heading, the others under it. It blocks until the
    /// dialog closes, so it runs on a thread of its own.
    pub fn print(owner: isize, text: &str) -> Printed {
        // SAFETY: a zeroed PRINTDLGW with its size, owner and flags set is what
        // the dialog expects; the handles it returns are freed once here, and
        // the device context is used only while it lives.
        unsafe {
            let mut dialog: PRINTDLGW = std::mem::zeroed();
            dialog.lStructSize = std::mem::size_of::<PRINTDLGW>() as u32;
            dialog.hwndOwner = owner as HWND;
            dialog.nCopies = 1;
            dialog.Flags = PD_RETURNDC
                | PD_NOPAGENUMS
                | PD_NOSELECTION
                | PD_HIDEPRINTTOFILE
                | PD_USEDEVMODECOPIESANDCOLLATE;
            let chosen = PrintDlgW(&mut dialog) != 0;
            let broken = !chosen && CommDlgExtendedError() != 0;
            for handle in [dialog.hDevMode, dialog.hDevNames] {
                if !handle.is_null() {
                    GlobalFree(handle);
                }
            }
            if dialog.hDC.is_null() {
                return if chosen || broken {
                    Printed::Failed
                } else {
                    Printed::Cancelled
                };
            }
            let printed = match (chosen, broken) {
                (true, _) if page(dialog.hDC, text) => Printed::Done,
                (false, false) => Printed::Cancelled,
                _ => Printed::Failed,
            };
            DeleteDC(dialog.hDC);
            printed
        }
    }

    /// One page of `text`, each line at its [`spot`]. Whether every one of them
    /// was drawn: a page that lacks a word is not sent.
    ///
    /// # Safety
    /// `dc` is a printer's device context.
    unsafe fn page(dc: HDC, text: &str) -> bool {
        let heading = text.lines().next().unwrap_or_default();
        let name = wide(heading);
        // SAFETY: `dc` is live for the call, `name` and every line outlive the
        // calls that read them, and each font is deleted once out of the
        // context.
        unsafe {
            let info = DOCINFOW {
                cbSize: std::mem::size_of::<DOCINFOW>() as i32,
                lpszDocName: name.as_ptr(),
                lpszOutput: std::ptr::null(),
                lpszDatatype: std::ptr::null(),
                fwType: 0,
            };
            let caps = |index| GetDeviceCaps(dc, index as i32) as f32;
            let across = caps(LOGPIXELSX) / 72.;
            let down = caps(LOGPIXELSY) / 72.;
            let (width, height) = (caps(HORZRES) / across, caps(VERTRES) / down);
            if spot(0, width, height).is_none() || StartDocW(dc, &info) <= 0 {
                return false;
            }
            let mut whole = StartPage(dc) > 0;
            for (i, line) in text.lines().enumerate() {
                let Some(at) = spot(i, width, height).filter(|_| !line.is_empty()) else {
                    continue;
                };
                let (weight, face) = match i {
                    0 => (FW_SEMIBOLD, "Segoe UI"),
                    1 => (FW_NORMAL, "Segoe UI"),
                    // The words in a face that tells `l` from `1`.
                    _ => (FW_NORMAL, "Consolas"),
                };
                let face = wide(face);
                let font = CreateFontW(
                    -((at.size * down) as i32),
                    0,
                    0,
                    0,
                    weight as i32,
                    0,
                    0,
                    0,
                    DEFAULT_CHARSET.into(),
                    OUT_DEFAULT_PRECIS.into(),
                    CLIP_DEFAULT_PRECIS.into(),
                    CLEARTYPE_QUALITY.into(),
                    0,
                    face.as_ptr(),
                );
                let before = SelectObject(dc, font);
                let words = wide(line);
                let (x, y) = ((at.x * across) as i32, (at.y * down) as i32);
                whole &= TextOutW(dc, x, y, words.as_ptr(), words.len() as i32 - 1) != 0;
                SelectObject(dc, before);
                DeleteObject(font);
            }
            if !whole || EndPage(dc) <= 0 {
                AbortDoc(dc);
                return false;
            }
            EndDoc(dc) > 0
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Every word is whole on the sheets a printer may be set to, upright
    /// or turned: a page that lost one would open nothing.
    #[test]
    fn every_word_stands_on_the_page() {
        for (w, h) in [(595., 842.), (612., 792.), (420., 595.), (298., 420.)] {
            for (width, height) in [(w, h), (h, w)] {
                let lines = HEAD + acta_core::vault::RECOVERY_WORDS;
                let mut seen = Vec::new();
                for line in HEAD..lines {
                    let at = spot(line, width, height).unwrap();
                    // "24. " and the longest word, 9 letters, in a face
                    // whose letters are 0.55 em wide.
                    let right = at.x + 13. * 0.55 * at.size;
                    assert!(right <= width, "{line} on {width} x {height}");
                    assert!(
                        at.y + 1.3 * at.size <= height,
                        "{line} on {width} x {height}"
                    );
                    assert!(!seen.contains(&(at.x as i32, at.y as i32)));
                    seen.push((at.x as i32, at.y as i32));
                }
            }
        }
        assert_eq!(spot(HEAD, 0., 0.), None);
        assert_eq!(spot(HEAD, 100., 80.), None);
    }
}
