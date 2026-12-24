//! The file of a Certificate or file entry, and a private key taken from a
//! file or the clipboard (components-vault.md 5, Certificate or file): read
//! by the app, sealed, and never shown before the person asks.

use std::path::{Path, PathBuf};

use acta_core::vault::file::{
    self as vf, CERT_FINGERPRINT, CERT_ISSUER, CERT_SERIAL, CERT_SUBJECT, CERT_VALID_FROM,
    CERT_VALID_UNTIL, FILE_MAX_BYTES, FILE_NAME, FILE_SIZE, FILE_TEXT, FileError, FileType,
    VaultFile, read_file,
};
use gpui::PathPromptOptions;
use zeroize::Zeroizing;

use super::*;

/// What a page is doing with files. Nothing of it outlives the page, the
/// reader's entry or the unlock it was asked under.
#[derive(Default)]
pub(super) struct FileSide {
    /// The password a bundle or a locked key waits for.
    pub(super) ask: Option<FileAsk>,
    /// The file just kept, still on this computer in clear.
    source: Option<(VaultEntryId, PathBuf)>,
    /// A line under a row: where the file was saved, or what failed.
    line: Option<(VaultEntryId, SecretField, FileLine)>,
    /// A `.env` file whose variables were just added.
    pub(super) env: Option<super::actions::EnvDone>,
    /// The system dialog open; a new one takes its place. A lock leaves it:
    /// what the person picks asks for the unlock again.
    pub(super) dialog: Option<Task<()>>,
    /// The file being read.
    pub(super) task: Option<Task<()>>,
}

pub(super) struct FileAsk {
    entry: VaultEntryId,
    path: PathBuf,
    bytes: Zeroizing<Vec<u8>>,
    input: Entity<InputState>,
    wrong: bool,
    _sub: Subscription,
}

enum FileLine {
    Saved(String),
    Error(String),
}

/// Why a picked file was not read.
pub(super) enum Unread {
    TooLarge,
    Failed,
}

/// The name of a path's file, as the entry keeps it.
pub(super) fn file_name(path: &Path) -> String {
    path.file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default()
}

/// The bytes of a picked file, never more than an entry keeps.
pub(super) fn read_path(path: &Path) -> Result<Zeroizing<Vec<u8>>, Unread> {
    use std::io::Read as _;
    let meta = std::fs::metadata(path).map_err(|_| Unread::Failed)?;
    if !meta.is_file() {
        return Err(Unread::Failed);
    }
    if meta.len() > FILE_MAX_BYTES as u64 {
        return Err(Unread::TooLarge);
    }
    // Whole at once: growing would leave copies behind.
    let mut bytes = Zeroizing::new(Vec::with_capacity(FILE_MAX_BYTES + 1));
    std::fs::File::open(path)
        .and_then(|f| f.take(FILE_MAX_BYTES as u64 + 1).read_to_end(&mut bytes))
        .map_err(|_| Unread::Failed)?;
    if bytes.len() > FILE_MAX_BYTES {
        return Err(Unread::TooLarge);
    }
    Ok(bytes)
}

/// Moves a file to the system's trash; it blocks.
pub(super) fn to_system_trash(path: &Path) -> bool {
    #[allow(unused_mut)]
    let mut trash = trash::TrashContext::new();
    // The Finder would ask the person to let Acta drive it.
    #[cfg(target_os = "macos")]
    {
        use trash::macos::{DeleteMethod, TrashContextExtMacos as _};
        trash.set_delete_method(DeleteMethod::NsFileManager);
    }
    trash.delete(path).is_ok()
}

fn type_key(kind: FileType) -> Key {
    match kind {
        FileType::PemPair => Key::VaultFileTypePemPair,
        FileType::PemCert => Key::VaultFileTypePemCert,
        FileType::DerCert => Key::VaultFileTypeDer,
        FileType::PemKey => Key::VaultFileTypePemPrivate,
        FileType::DerKey => Key::VaultFileTypeDerPrivate,
        FileType::Pkcs12 => Key::VaultFileTypeP12,
        FileType::OpenVpn => Key::VaultFileTypeOvpn,
        FileType::WireGuard => Key::VaultFileTypeWireguard,
        FileType::Kubeconfig => Key::VaultFileTypeKubeconfig,
        FileType::Other => Key::VaultFileTypeOther,
    }
}

/// A fingerprint at rest: its first and last pairs.
fn middle_cut(text: &str) -> String {
    const HEAD: usize = 17;
    const TAIL: usize = 11;
    let n = text.chars().count();
    if n <= HEAD + TAIL + 1 {
        return text.to_owned();
    }
    let head: String = text.chars().take(HEAD).collect();
    let tail: String = text.chars().skip(n - TAIL).collect();
    format!("{head}\u{2026}{tail}")
}

impl VaultPage {
    /// Nothing of a file stays: the entry, the page or the unlock went.
    pub(super) fn forget_file(&mut self) {
        self.file = FileSide::default();
    }

    /// Whether `id` is still the entry on the page or in the reader.
    pub(super) fn shows(&self, id: VaultEntryId) -> bool {
        match self.scope {
            Scope::Entry(shown) => shown == id,
            Scope::List(_) => self.selected == Some(id),
        }
    }

    /// A lock takes the file waiting for its password with it.
    pub(super) fn file_locked(&mut self) {
        self.file.ask = None;
        self.file.task = None;
    }

    // ---- picking ----

    /// "Choose file...", "Replace file...": the system's open dialog, once
    /// the vault is open. `into` is the File row or a server's Private key.
    pub(super) fn choose_file(
        &mut self,
        id: VaultEntryId,
        into: SecretField,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.when_unlocked(
            move |page, window, cx| {
                let chosen = cx.prompt_for_paths(PathPromptOptions {
                    files: true,
                    directories: false,
                    multiple: false,
                    prompt: None,
                });
                page.file.dialog = Some(cx.spawn_in(window, async move |page, cx| {
                    let Ok(Ok(Some(paths))) = chosen.await else {
                        return;
                    };
                    let Some(path) = paths.into_iter().next() else {
                        return;
                    };
                    let _ = page.update_in(cx, |page, window, cx| {
                        page.take_file(id, into, path, window, cx)
                    });
                }));
            },
            window,
            cx,
        );
    }

    /// Reads a picked or dropped file and keeps it.
    pub(super) fn take_file(
        &mut self,
        id: VaultEntryId,
        into: SecretField,
        path: PathBuf,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.when_unlocked(
            move |page, window, cx| {
                page.ws.update(cx, |ws, _| ws.vault_used());
                page.forget_file();
                page.edit = None;
                let from = path.clone();
                let read = cx.background_executor().spawn(async move {
                    let bytes = read_path(&from)?;
                    let name = file_name(&from);
                    let file = read_file(&name, bytes.clone(), None);
                    Ok((bytes, file))
                });
                page.file.task = Some(cx.spawn_in(window, async move |page, cx| {
                    let read = read.await;
                    let _ = page.update_in(cx, |page, window, cx| match read {
                        Err(why) => page.unread(id, into, why, &path, cx),
                        Ok((bytes, _)) if into == SecretField::PrivateKey => {
                            page.keep_key_file(id, &bytes, path, window, cx)
                        }
                        Ok((_, Ok(file))) => page.keep_file(id, file, path, window, cx),
                        Ok((_, Err(FileError::TooLarge))) => {
                            page.unread(id, into, Unread::TooLarge, &path, cx)
                        }
                        Ok((bytes, Err(_))) => page.ask_password(id, path, bytes, window, cx),
                    });
                }));
            },
            window,
            cx,
        );
    }

    fn unread(
        &mut self,
        id: VaultEntryId,
        row: SecretField,
        why: Unread,
        path: &Path,
        cx: &mut Context<Self>,
    ) {
        let locale = settings::locale(cx);
        let words = match why {
            Unread::TooLarge => text(locale, Key::VaultFileTooLarge),
            Unread::Failed => tr(
                locale,
                Key::AttachReadFailed,
                &[("name", Arg::Text(&file_name(path)))],
            ),
        };
        self.file.line = Some((id, row, FileLine::Error(words)));
        cx.notify();
    }

    fn keep_file(
        &mut self,
        id: VaultEntryId,
        file: VaultFile,
        path: PathBuf,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let source = file.kind.holds_key(file.sealed.is_some()).then_some(path);
        self.keep(
            id,
            source,
            None,
            move |key, store| key.set_file(store, id, &file, Author::Human),
            window,
            cx,
        );
    }

    /// Seals what a file held, then says the file is still there.
    fn keep(
        &mut self,
        id: VaultEntryId,
        source: Option<PathBuf>,
        pasted: Option<crate::vault_clipboard::Mark>,
        write: impl FnOnce(&v::UnlockedVault, &mut acta_core::store::Store) -> acta_core::Result<()>
        + Send
        + 'static,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        // Locked meanwhile (a long password, an open dialog): it unlocks
        // again, and a cancelled unlock keeps nothing.
        self.when_unlocked(
            move |page, _, cx| {
                let Some(key) = page.ws.read(cx).vault.lock.key() else {
                    return;
                };
                let written = page.ws.update(cx, |ws, cx| {
                    ws.vault_used();
                    ws.write_vault_entry(id, cx, move |store| write(&key, store))
                });
                cx.spawn(async move |page, cx| {
                    if written.await.is_err() {
                        return;
                    }
                    let _ = page.update(cx, |page, cx| {
                        // Emptied only now: until it is kept, the clipboard
                        // may be the key's only place.
                        if let Some(mark) = pasted {
                            let _ = crate::vault_clipboard::clear_if_ours(&mark, cx);
                        }
                        page.rows_changed();
                        if page.shows(id) {
                            page.file.source = source.map(|path| (id, path));
                        }
                        cx.notify();
                    });
                })
                .detach();
            },
            window,
            cx,
        );
    }

    // ---- a private key ----

    fn keep_key_file(
        &mut self,
        id: VaultEntryId,
        bytes: &[u8],
        path: PathBuf,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let key = std::str::from_utf8(bytes).ok().and_then(vf::private_key);
        match key {
            Some((key, locked)) => self.keep_key(id, key, locked, Some(path), None, window, cx),
            None => self.unread(id, SecretField::PrivateKey, Unread::Failed, &path, cx),
        }
    }

    /// "Paste key": the clipboard read in the app, then emptied.
    pub(super) fn paste_key(
        &mut self,
        id: VaultEntryId,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.when_unlocked(
            move |page, window, cx| {
                page.forget_file();
                let found = crate::vault_clipboard::take_text(cx)
                    .and_then(|(text, mark)| Some((vf::private_key(&text)?, mark)));
                let Some(((key, locked), mark)) = found else {
                    let words = text(settings::locale(cx), Key::VaultKeyPasteNone);
                    page.file.line = Some((id, SecretField::PrivateKey, FileLine::Error(words)));
                    cx.notify();
                    return;
                };
                page.keep_key(id, key, locked, None, Some(mark), window, cx);
            },
            window,
            cx,
        );
    }

    #[allow(clippy::too_many_arguments)]
    fn keep_key(
        &mut self,
        id: VaultEntryId,
        key: SecretValue,
        locked: bool,
        source: Option<PathBuf>,
        pasted: Option<crate::vault_clipboard::Mark>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.keep(
            id,
            source,
            pasted,
            move |vault, store| {
                vault.set_secret(
                    store,
                    id,
                    &SecretField::PrivateKey,
                    Some(&key),
                    Author::Human,
                )
            },
            window,
            cx,
        );
        // A locked key's passphrase goes in the next row.
        if locked {
            self.open_editor(id, Target::Secret(SecretField::Passphrase), window, cx);
        }
    }

    // ---- the password of a bundle ----

    fn ask_password(
        &mut self,
        id: VaultEntryId,
        path: PathBuf,
        bytes: Zeroizing<Vec<u8>>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let input = cx.new(|cx| InputState::new(window, cx).masked(true));
        input.update(cx, |s, cx| s.focus(window, cx));
        let sub =
            cx.subscribe_in(
                &input,
                window,
                |page, _, event: &InputEvent, window, cx| match event {
                    InputEvent::PressEnter { .. } => page.open_with_password(window, cx),
                    InputEvent::Change => {
                        if let Some(ask) = &mut page.file.ask {
                            ask.wrong = false;
                        }
                        page.ws.update(cx, |ws, _| ws.vault_used());
                        cx.notify();
                    }
                    _ => {}
                },
            );
        self.file.ask = Some(FileAsk {
            entry: id,
            path,
            bytes,
            input,
            wrong: false,
            _sub: sub,
        });
        cx.notify();
    }

    fn open_with_password(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(ask) = &self.file.ask else {
            return;
        };
        let password = SecretValue::new(ask.input.read(cx).value().to_string());
        let (id, path, bytes) = (ask.entry, ask.path.clone(), ask.bytes.clone());
        let name = file_name(&path);
        let read = cx
            .background_executor()
            .spawn(async move { read_file(&name, bytes, Some(&password)) });
        self.file.task = Some(cx.spawn_in(window, async move |page, cx| {
            let read = read.await;
            let _ = page.update_in(cx, |page, window, cx| match read {
                Ok(file) => {
                    page.close_password(window, cx);
                    page.keep_file(id, file, path, window, cx);
                }
                Err(_) => {
                    if let Some(ask) = &mut page.file.ask {
                        ask.wrong = true;
                        ask.input.update(cx, |s, cx| {
                            s.focus(window, cx);
                            s.select_all(window, cx);
                        });
                    }
                    cx.notify();
                }
            });
        }));
    }

    /// Cancel keeps nothing of the file.
    pub(super) fn close_password(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.file.ask = None;
        window.focus(&self.focus, cx);
        cx.notify();
    }

    // ---- saving, clearing ----

    /// "Save as...": the file as it came, where the person says and nowhere
    /// else.
    pub(super) fn save_file_as(
        &mut self,
        id: VaultEntryId,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.when_unlocked(
            move |page, window, cx| {
                let Some(e) = page.entry(id) else { return };
                // A backup's name is not trusted to be one.
                let name = file_name(Path::new(e.file_field(FILE_NAME).unwrap_or_default()));
                let holds_key = e
                    .file_type()
                    .is_some_and(|kind| kind.holds_key(e.has(&SecretField::File)));
                page.file.line = None;
                let chosen = cx.prompt_for_new_path(Path::new(""), Some(&name));
                page.file.dialog = Some(cx.spawn_in(window, async move |page, cx| {
                    let Ok(Ok(Some(path))) = chosen.await else {
                        return;
                    };
                    let _ = page.update_in(cx, |page, window, cx| {
                        page.save_file_to(id, path, holds_key, window, cx)
                    });
                }));
            },
            window,
            cx,
        );
    }

    fn save_file_to(
        &mut self,
        id: VaultEntryId,
        path: PathBuf,
        holds_key: bool,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.when_unlocked(
            move |page, _, cx| {
                let Some(key) = page.ws.read(cx).vault.lock.key() else {
                    return;
                };
                page.ws.update(cx, |ws, _| ws.vault_used());
                let db = page.ws.read(cx).db.clone();
                let saved = cx.background_executor().spawn(async move {
                    let bytes = key
                        .file(&db.lock(), id)
                        .map_err(|e| e.to_string())?
                        // Never an empty file over the one that was there.
                        .ok_or_else(|| acta_core::Error::NotFound(id.to_string()).to_string())?;
                    crate::attach_ui::write_replacing(&mut bytes.as_slice(), &path, holds_key)
                        .map(|()| file_name(&path))
                        .map_err(|e| e.to_string())
                });
                cx.spawn(async move |page, cx| {
                    let saved = saved.await;
                    let _ = page.update(cx, |page, cx| {
                        let line = match saved {
                            Ok(name) => holds_key.then_some(FileLine::Saved(name)),
                            Err(reason) => Some(FileLine::Error(tr(
                                settings::locale(cx),
                                Key::VaultFileSaveFailed,
                                &[("reason", Arg::Text(&reason))],
                            ))),
                        };
                        if page.shows(id) {
                            page.file.line = line.map(|l| (id, SecretField::File, l));
                        }
                        cx.notify();
                    });
                })
                .detach();
            },
            window,
            cx,
        );
    }

    pub(super) fn clear_file(&mut self, id: VaultEntryId, cx: &mut Context<Self>) {
        self.menu = None;
        self.forget_file();
        self.rows_changed();
        self.ws.update(cx, |ws, cx| {
            ws.write_vault_entry(id, cx, move |store| {
                store.clear_vault_file(id, Author::Human)
            })
            .detach()
        });
        cx.notify();
    }

    fn trash_source(&mut self, cx: &mut Context<Self>) {
        let Some((id, path)) = self.file.source.take() else {
            return;
        };
        let row = if self.entry(id).is_some_and(|e| e.file_type().is_some()) {
            SecretField::File
        } else {
            SecretField::PrivateKey
        };
        let from = path.clone();
        let gone = cx
            .background_executor()
            .spawn(async move { to_system_trash(&from) });
        cx.spawn(async move |page, cx| {
            let gone = gone.await;
            let _ = page.update(cx, |page, cx| {
                if !gone && page.shows(id) {
                    let words = tr(
                        settings::locale(cx),
                        Key::VaultImportTrashFailed,
                        &[("path", Arg::Text(&path.display().to_string()))],
                    );
                    page.file.line = Some((id, row, FileLine::Error(words)));
                }
                cx.notify();
            });
        })
        .detach();
        cx.notify();
    }

    // ---- drawing ----

    /// The File row at rest: the bullets of what is sealed, then the name
    /// and the size, which are public.
    pub(super) fn file_value(
        &self,
        e: &VaultEntry,
        unlocked: bool,
        locale: Locale,
        t: &Tokens,
    ) -> AnyElement {
        if e.file_type().is_none() {
            return type_scale::UI
                .el()
                .text_color(t.text_tertiary)
                .child(text(locale, Key::VaultFileNone))
                .into_any_element();
        }
        let size = e
            .file_field(FILE_SIZE)
            .and_then(|s| s.parse().ok())
            .unwrap_or(0);
        let words = tr(
            locale,
            Key::VaultFileSummary,
            &[
                (
                    "name",
                    Arg::Text(e.file_field(FILE_NAME).unwrap_or_default()),
                ),
                ("size", Arg::Text(&crate::attach::size_label(locale, size))),
            ],
        );
        let sealed = e.has(&SecretField::File);
        let shown = if sealed {
            format!("\u{b7} {words}")
        } else {
            words.clone()
        };
        div()
            .min_w_0()
            .flex()
            .flex_row()
            .items_center()
            .gap(px(4.))
            .when(sealed && unlocked, |d| {
                d.child(
                    type_scale::CODE
                        .el()
                        .flex_shrink_0()
                        .text_color(t.text_secondary)
                        .child(BULLETS),
                )
            })
            .when(sealed && !unlocked, |d| {
                d.child(locked_line(text(locale, Key::VaultLocked), t))
            })
            .child(
                type_scale::SMALL
                    .el()
                    .id(SharedString::from(format!("vault-file-{}", e.id.0)))
                    .min_w_0()
                    .truncate()
                    .text_color(t.text_tertiary)
                    .tooltip(ui::tip(words))
                    .child(shown),
            )
            .into_any_element()
    }

    /// Whether the File row can be revealed and copied: a sealed text.
    pub(super) fn file_readable(e: &VaultEntry) -> bool {
        e.has(&SecretField::File) && e.file_field(FILE_TEXT).is_some()
    }

    /// The line under `field`'s row, if it has one.
    pub(super) fn file_line(
        &self,
        id: VaultEntryId,
        field: &SecretField,
        locale: Locale,
        t: &Tokens,
    ) -> Option<AnyElement> {
        let (entry, row, line) = self.file.line.as_ref()?;
        if *entry != id || row != field {
            return None;
        }
        Some(match line {
            FileLine::Saved(name) => type_scale::SMALL
                .el()
                .text_color(t.text_secondary)
                .child(tr(
                    locale,
                    Key::VaultFileSavedSealed,
                    &[("file", Arg::Text(name))],
                ))
                .into_any_element(),
            FileLine::Error(words) => error_line(words.clone(), t),
        })
    }

    /// "client.p12 is still on this computer": at the top of the Secrets
    /// region, until the person answers.
    pub(super) fn source_notice(
        &self,
        id: VaultEntryId,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> Option<AnyElement> {
        let (_, path) = self.file.source.as_ref().filter(|(e, _)| *e == id)?;
        let words = tr(
            locale,
            Key::VaultFileSourceNotice,
            &[("file", Arg::Text(&file_name(path)))],
        );
        Some(
            ui::notice_frame(Some((Icon::TriangleAlert, t.warning)), t)
                .mb(px(8.))
                .child(
                    div()
                        .flex_1()
                        .min_w_0()
                        .flex()
                        .flex_col()
                        .gap(px(4.))
                        .child(
                            type_scale::UI
                                .el()
                                .py(px(4.))
                                .text_color(t.text_primary)
                                .child(words),
                        )
                        .child(
                            div()
                                .flex()
                                .flex_row()
                                .flex_wrap()
                                .gap(px(8.))
                                .ml(px(-8.))
                                .child(
                                    ui::button(
                                        "vault-source-trash",
                                        text(locale, Key::VaultImportTrash),
                                        Variant::Ghost,
                                        false,
                                        t,
                                    )
                                    .on_click(cx.listener(|page, _, _, cx| page.trash_source(cx))),
                                )
                                .child(
                                    ui::button(
                                        "vault-source-keep",
                                        text(locale, Key::VaultFileKeep),
                                        Variant::Ghost,
                                        false,
                                        t,
                                    )
                                    .on_click(cx.listener(
                                        |page, _, _, cx| {
                                            page.file.source = None;
                                            cx.notify();
                                        },
                                    )),
                                ),
                        ),
                )
                .into_any_element(),
        )
    }

    /// Type and what the certificate says: read from the file, never
    /// edited.
    pub(super) fn file_props(
        &self,
        e: &VaultEntry,
        locale: Locale,
        t: &Tokens,
    ) -> Vec<(String, AnyElement)> {
        if e.kind != VaultKind::Certificate {
            return Vec::new();
        }
        let line = |id: &str, words: String, tip: bool| {
            type_scale::UI
                .el()
                .id(SharedString::from(format!("vault-file-{id}-{}", e.id.0)))
                .min_w_0()
                .truncate()
                .text_color(t.text_primary)
                .when(tip, |d| d.tooltip(ui::tip(words.clone())))
                .child(words)
                .into_any_element()
        };
        let kind = match e.file_type() {
            Some(kind) => line("type", text(locale, type_key(kind)), false),
            None => type_scale::UI
                .el()
                .text_color(t.text_tertiary)
                .child(text(locale, Key::VaultNotSet))
                .into_any_element(),
        };
        let mut rows = vec![(text(locale, Key::VaultPropFileType), kind)];
        for (name, key) in [
            (CERT_SUBJECT, Key::VaultPropSubject),
            (CERT_ISSUER, Key::VaultPropIssuer),
        ] {
            if let Some(words) = e.file_field(name) {
                rows.push((text(locale, key), line(name, words.to_owned(), true)));
            }
        }
        for (name, key) in [
            (CERT_SERIAL, Key::VaultPropSerial),
            (CERT_FINGERPRINT, Key::VaultPropFingerprint),
        ] {
            if let Some(words) = e.file_field(name) {
                rows.push((
                    text(locale, key),
                    machine_value(e.id, name, words, locale, t),
                ));
            }
        }
        let date = |name| e.file_field(name).and_then(|d| d.parse::<i64>().ok());
        if let Some(from) = date(CERT_VALID_FROM) {
            let words = crate::when::date(locale, from);
            rows.push((
                text(locale, Key::VaultPropValidFrom),
                line("from", words, false),
            ));
        }
        if let Some(until) = date(CERT_VALID_UNTIL) {
            let words = crate::when::date(locale, until);
            let soon = vm::cert_days(e).map(|days| {
                type_scale::SMALL
                    .el()
                    .flex()
                    .flex_row()
                    .flex_shrink_0()
                    .items_center()
                    .gap(px(4.))
                    .text_color(t.text_secondary)
                    .font_features(type_scale::tabular())
                    .child(icon(Icon::ClockAlert, 14., t.warning))
                    .child(vm::cert_words(locale, days))
            });
            rows.push((
                text(locale, Key::VaultPropValidUntil),
                div()
                    .flex()
                    .flex_row()
                    .items_center()
                    .gap(px(8.))
                    .child(line("until", words, false))
                    .children(soon)
                    .into_any_element(),
            ));
        }
        rows
    }

    /// A file dropped on a Certificate or file entry is its new file.
    pub(super) fn drop_zone(
        &self,
        e: &VaultEntry,
        content: AnyElement,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        if e.kind != VaultKind::Certificate || e.secrets.iter().any(|s| s.from_backup) {
            return content;
        }
        let id = e.id;
        let over = t.accent_subtle;
        div()
            .id(SharedString::from(format!("vault-drop-{}", id.0)))
            .size_full()
            .drag_over::<gpui::ExternalPaths>(move |s, _, _, _| s.bg(over))
            .on_drop(
                cx.listener(move |page, paths: &gpui::ExternalPaths, window, cx| {
                    if let Some(path) = paths.paths().first() {
                        page.take_file(id, SecretField::File, path.clone(), window, cx);
                    }
                }),
            )
            .child(content)
            .into_any_element()
    }

    /// "Password of client.p12" (dialog of 440).
    pub(super) fn render_password(
        &self,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> Option<AnyElement> {
        let ask = self.file.ask.as_ref()?;
        let name = file_name(&ask.path);
        let mut buttons = vec![
            ui::button(
                "vault-file-cancel",
                text(locale, Key::CommonCancel),
                Variant::Secondary,
                false,
                t,
            )
            .on_click(cx.listener(|page, _, window, cx| page.close_password(window, cx)))
            .into_any_element(),
            ui::button(
                "vault-file-open",
                text(locale, Key::VaultFileOpen),
                Variant::Primary,
                false,
                t,
            )
            .on_click(cx.listener(|page, _, window, cx| page.open_with_password(window, cx)))
            .into_any_element(),
        ];
        if cfg!(windows) {
            buttons.reverse();
        }
        let body = div()
            .flex()
            .flex_col()
            .child(
                type_scale::HEADING
                    .el()
                    .text_color(t.text_primary)
                    .child(tr(
                        locale,
                        Key::VaultFilePasswordTitle,
                        &[("file", Arg::Text(&name))],
                    )),
            )
            .child(
                type_scale::UI
                    .el()
                    .mt(px(8.))
                    .text_color(t.text_secondary)
                    .child(text(locale, Key::VaultFilePasswordBody)),
            )
            .child(
                ui::typing_box(ask.input.read(cx).focus_handle(cx), ask.wrong, t)
                    .mt(px(16.))
                    .h(px(28.))
                    .flex()
                    .items_center()
                    .child(
                        Input::new(&ask.input)
                            .appearance(false)
                            .px(px(0.))
                            .text_size(px(type_scale::UI.size()))
                            .mask_toggle(),
                    ),
            )
            .children(ask.wrong.then(|| {
                div()
                    .mt(px(4.))
                    .child(error_line(text(locale, Key::VaultFilePasswordWrong), t))
            }))
            .child(button_row(buttons));
        Some(dialog("vault-file-scrim", 440., &self.modal, body, t))
    }
}

/// A serial or a fingerprint: mono, cut in its middle, its whole in the
/// tooltip and a copy on hover (public: nothing to clear).
fn machine_value(
    id: VaultEntryId,
    name: &str,
    value: &str,
    locale: Locale,
    t: &Tokens,
) -> AnyElement {
    let group = SharedString::from(format!("vault-file-{name}-{}", id.0));
    let whole = value.to_owned();
    div()
        .group(group.clone())
        .flex()
        .flex_row()
        .items_center()
        .gap(px(4.))
        .child(
            type_scale::CODE_SMALL
                .el()
                .id(group.clone())
                .min_w_0()
                .truncate()
                .text_color(t.text_primary)
                .tooltip(ui::tip(whole.clone()))
                .child(middle_cut(value)),
        )
        .child(
            ui::ghost_icon_button(
                SharedString::from(format!("vault-file-copy-{name}-{}", id.0)),
                Icon::Copy,
                24.,
                false,
                false,
                true,
                t,
            )
            .opacity(0.)
            .group_hover(group, |s| s.opacity(1.))
            .focus_visible(|s| s.opacity(1.))
            .tooltip(ui::tip(text(locale, Key::VaultCopy)))
            .on_click(move |_, _, cx| {
                cx.write_to_clipboard(gpui::ClipboardItem::new_string(whole.clone()))
            }),
        )
        .into_any_element()
}

#[cfg(test)]
mod tests {
    use super::*;

    const P12: &[u8] = include_bytes!("../../../acta-core/src/vault/fixtures/own.p12");
    const LOCKED: &str = include_str!("../../../acta-core/src/vault/fixtures/locked.pem");

    #[test]
    fn a_fingerprint_is_cut_in_its_middle() {
        let long = "74:a0:d9:95:7b:2a:32:9a:e1:de:d9:3b:1f:49";
        assert_eq!(middle_cut(long), "74:a0:d9:95:7b:2a\u{2026}d9:3b:1f:49");
        assert_eq!(middle_cut("12:34:ab:cd"), "12:34:ab:cd");
    }

    #[test]
    fn a_picked_file_is_read_whole_or_refused() {
        let dir = tempfile::tempdir().unwrap();
        assert!(matches!(read_path(dir.path()), Err(Unread::Failed)));
        let path = dir.path().join("licence.txt");
        assert!(matches!(read_path(&path), Err(Unread::Failed)));
        std::fs::write(&path, vec![b'a'; FILE_MAX_BYTES]).unwrap();
        assert_eq!(read_path(&path).ok().unwrap().len(), FILE_MAX_BYTES);
        std::fs::write(&path, vec![b'a'; FILE_MAX_BYTES + 1]).unwrap();
        assert!(matches!(read_path(&path), Err(Unread::TooLarge)));
    }

    /// A bundle asks its password, says a wrong one, then is kept with the
    /// notice that its file is still there; Save as gives it back; a lock
    /// takes a waiting file with it.
    #[gpui::test]
    fn a_bundle_is_opened_kept_and_given_back(cx: &mut gpui::TestAppContext) {
        use acta_core::vault::{MasterPassword, UnlockedVault};
        let (db, dir) = crate::page_state::test_support::temp_db();
        let (key, cert, server) = {
            let mut store = db.lock();
            let password = MasterPassword::new("alexandre-test-password".into());
            let key = UnlockedVault::create(&mut store, &password).unwrap();
            let mut entry = |title: &str, kind| {
                store
                    .create_vault_entry(title, kind, ContactLevel::All, Author::Human)
                    .unwrap()
            };
            let cert = entry("Client", VaultKind::Certificate);
            (key, cert, entry("Staging", VaultKind::Server))
        };
        let path = dir.path().join("client.p12");
        std::fs::write(&path, P12).unwrap();
        let drawn = ui::fitted::test_support::draw(cx, (1180., 840.), |window, cx| {
            let ws = cx.new(|cx| Workspace::new(db.clone(), cx));
            ws.update(cx, |ws, cx| {
                ws.reload(cx);
                ws.vault_unlocked(key, cx);
            });
            VaultPage::new(ws, Scope::List(None), window, cx)
        });
        let page = drawn.page.clone();
        let cx = drawn.cx;
        cx.executor().allow_parking();
        let take = |id, into: SecretField, path: &Path, cx: &mut gpui::VisualTestContext| {
            let path = path.to_path_buf();
            page.update_in(cx, |page, window, cx| {
                page.take_file(id, into, path, window, cx)
            });
            cx.run_until_parked();
        };
        let answer = |typed: &str, cx: &mut gpui::VisualTestContext| {
            page.update_in(cx, |page, window, cx| {
                let input = page.file.ask.as_ref().unwrap().input.clone();
                input.update(cx, |s, cx| s.set_value(typed.to_owned(), window, cx));
                page.open_with_password(window, cx);
            });
            cx.run_until_parked();
        };
        take(cert, SecretField::File, &path, cx);
        answer("other", cx);
        page.read_with(cx, |page, _| {
            assert!(page.file.ask.as_ref().unwrap().wrong);
        });
        assert!(db.lock().vault_entry(cert).unwrap().file_type().is_none());
        // None of what is typed there reaches the page behind.
        page.update_in(cx, |page, window, cx| {
            window.activate_window();
            page.select(cert, cx);
            page.take_file(cert, SecretField::File, path.clone(), window, cx);
        });
        cx.run_until_parked();
        cx.simulate_keystrokes("down e m delete");
        page.read_with(cx, |page, cx| {
            let ask = page.file.ask.as_ref().unwrap();
            assert_eq!(ask.input.read(cx).value().as_ref() as &str, "em");
        });
        cx.simulate_keystrokes("enter");
        cx.run_until_parked();
        page.update_in(cx, |page, window, cx| {
            assert!(page.file.ask.as_ref().unwrap().wrong && page.edit.is_none());
            assert!(page.modal.contains_focused(window, cx));
        });
        assert!(db.lock().vault_entry(cert).is_ok());
        answer("alexandre", cx);
        page.read_with(cx, |page, _| {
            assert!(page.file.ask.is_none());
            assert_eq!(page.file.source.as_ref().unwrap().1, path);
        });
        let e = db.lock().vault_entry(cert).unwrap();
        assert_eq!(e.file_type(), Some(FileType::Pkcs12));
        assert!(!VaultPage::file_readable(&e));

        let copy = dir.path().join("copy.p12");
        page.update_in(cx, |page, window, cx| {
            page.save_file_to(cert, copy.clone(), true, window, cx)
        });
        cx.run_until_parked();
        assert_eq!(std::fs::read(&copy).unwrap(), P12);
        page.read_with(cx, |page, _| {
            assert!(matches!(page.file.line, Some((_, _, FileLine::Saved(_)))));
        });

        // A server's locked key goes in its row, and asks its passphrase.
        let pem = dir.path().join("id.pem");
        std::fs::write(&pem, LOCKED).unwrap();
        take(server, SecretField::PrivateKey, &pem, cx);
        let e = db.lock().vault_entry(server).unwrap();
        assert!(e.has(&SecretField::PrivateKey) && e.file_type().is_none());
        page.read_with(cx, |page, _| {
            let edit = page.edit.as_ref().unwrap();
            assert_eq!(edit.target, Target::Secret(SecretField::Passphrase));
        });

        take(cert, SecretField::File, &path, cx);
        page.update(cx, |page, cx| {
            page.file.dialog = Some(Task::ready(()));
            assert!(page.file.ask.is_some());
            page.ws.update(cx, |ws, cx| ws.lock_vault(cx));
        });
        cx.run_until_parked();
        // An open system dialog outlives the lock: what it answers unlocks
        // again.
        page.read_with(cx, |page, _| {
            assert!(page.file.ask.is_none() && page.file.dialog.is_some());
        });
    }
}
