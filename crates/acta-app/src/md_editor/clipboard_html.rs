//! The clipboard's HTML on Windows ("HTML Format", CF_HTML): GPUI reads
//! only its text, and the editor converts pasted HTML to Markdown
//! (components-editor.md 5, Paste). The header CF_HTML puts before the
//! markup is skipped by `acta_editor::html`.

use windows_sys::Win32::System::DataExchange::{
    CloseClipboard, GetClipboardData, IsClipboardFormatAvailable, OpenClipboard,
    RegisterClipboardFormatW,
};
use windows_sys::Win32::System::Memory::{GlobalLock, GlobalSize, GlobalUnlock};

/// The most HTML read: the converter refuses more than 1 MB anyway.
const LIMIT: usize = 4 * 1024 * 1024;

/// The HTML on the clipboard, if any.
pub fn read() -> Option<String> {
    let name: Vec<u16> = "HTML Format\0".encode_utf16().collect();
    // SAFETY: the name is NUL-terminated UTF-16; the clipboard is opened
    // and closed here, the global memory locked and unlocked around the
    // copy, and its size bounds the read.
    unsafe {
        let format = RegisterClipboardFormatW(name.as_ptr());
        if format == 0 || IsClipboardFormatAvailable(format) == 0 {
            return None;
        }
        if OpenClipboard(std::ptr::null_mut()) == 0 {
            return None;
        }
        let handle = GetClipboardData(format);
        let mut out = None;
        if !handle.is_null() {
            let size = GlobalSize(handle);
            let ptr = GlobalLock(handle) as *const u8;
            if !ptr.is_null() && size > 0 && size <= LIMIT {
                let bytes = std::slice::from_raw_parts(ptr, size);
                let end = bytes.iter().position(|&b| b == 0).unwrap_or(bytes.len());
                out = Some(String::from_utf8_lossy(&bytes[..end]).into_owned());
            }
            if !ptr.is_null() {
                GlobalUnlock(handle);
            }
        }
        CloseClipboard();
        out
    }
}
