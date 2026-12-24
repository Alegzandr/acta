//! "Print..." of a recovery key (components-vault.md 5, Create the vault):
//! the system's print dialog, then one page laid out in memory. Acta writes
//! nothing to a file: what the printer the person picked does with the page
//! is theirs.

use windows_sys::Win32::Foundation::{GlobalFree, HWND};
use windows_sys::Win32::Graphics::Gdi::{
    CLEARTYPE_QUALITY, CLIP_DEFAULT_PRECIS, CreateFontW, DEFAULT_CHARSET, DeleteDC, DeleteObject,
    FW_NORMAL, FW_SEMIBOLD, GetDeviceCaps, HDC, LOGPIXELSX, LOGPIXELSY, OUT_DEFAULT_PRECIS,
    SelectObject, TextOutW,
};
use windows_sys::Win32::Storage::Xps::{AbortDoc, DOCINFOW, EndDoc, EndPage, StartDocW, StartPage};
use windows_sys::Win32::UI::Controls::Dialogs::{
    PD_HIDEPRINTTOFILE, PD_NOPAGENUMS, PD_NOSELECTION, PD_RETURNDC, PD_USEDEVMODECOPIESANDCOLLATE,
    PRINTDLGW, PrintDlgW,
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
/// dialog closes, so it runs on a thread of its own. Whether a page was
/// handed to a printer.
pub fn print(owner: isize, text: &str) -> bool {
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
        for handle in [dialog.hDevMode, dialog.hDevNames] {
            if !handle.is_null() {
                GlobalFree(handle);
            }
        }
        if dialog.hDC.is_null() {
            return false;
        }
        let printed = chosen && page(dialog.hDC, text);
        DeleteDC(dialog.hDC);
        printed
    }
}

/// One page: the heading, then a line for each other line of `text`.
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
        if StartDocW(dc, &info) <= 0 {
            return false;
        }
        if StartPage(dc) <= 0 {
            AbortDoc(dc);
            return false;
        }
        let dots = |points: i32, axis| points * GetDeviceCaps(dc, axis as i32) / 72;
        // An inch from the edges of what the printer can reach.
        let left = dots(72, LOGPIXELSX);
        let mut top = dots(72, LOGPIXELSY);
        for (i, line) in text.lines().enumerate() {
            let (size, step, weight, face) = match i {
                0 => (18, 26, FW_SEMIBOLD, "Segoe UI"),
                1 => (11, 18, FW_NORMAL, "Segoe UI"),
                // The words in a face that tells `l` from `1`.
                _ => (13, 20, FW_NORMAL, "Consolas"),
            };
            if !line.is_empty() {
                let face = wide(face);
                let font = CreateFontW(
                    -dots(size, LOGPIXELSY),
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
                TextOutW(dc, left, top, words.as_ptr(), words.len() as i32 - 1);
                SelectObject(dc, before);
                DeleteObject(font);
            }
            top += dots(step, LOGPIXELSY);
        }
        if EndPage(dc) <= 0 {
            AbortDoc(dc);
            return false;
        }
        EndDoc(dc) > 0
    }
}
