//! The attached images a Markdown text shows, `![alt](A-5)` (docs/design/
//! components-editor.md 5, Images): which file an id names in a project,
//! and its pixels, decrypted and decoded off the UI thread and kept in
//! memory only. A page asks at each frame ([`file`], [`picture`]); what is
//! not known yet is read in the background and redraws the windows.

use std::collections::HashMap;
use std::io::Read as _;
use std::rc::Rc;
use std::sync::Arc;
use std::time::{Duration, Instant};

use acta_core::model::{Attachment, AttachmentId, FileKind, ProjectId};
use acta_core::store::Store;
use gpui::{App, AppContext as _, Context, Entity, Global, RenderImage, Subscription};

/// The largest a decoded picture is kept, in device pixels: twice the
/// widest column by twice the 480 a block image is tall at most.
const MAX_WIDTH: u32 = 2400;
const MAX_HEIGHT: u32 = 960;

/// Pictures no frame drew for this long go once there are more than
/// [`KEEP_BYTES`].
const KEEP_FOR: Duration = Duration::from_secs(5);
const KEEP_BYTES: usize = 64 * 1024 * 1024;

/// What an attachment id names in a project.
#[derive(Clone)]
pub(crate) enum Look {
    /// Not read yet.
    Reading,
    /// No live file of this project has the id.
    Missing,
    /// The file, and the files of its owner (the viewer steps through them).
    File(Rc<(Attachment, Vec<Attachment>)>),
}

struct Looked {
    look: Look,
    /// Read since the data last changed.
    fresh: bool,
    reading: bool,
}

/// A picture of an attachment.
#[derive(Clone)]
pub(crate) enum Picture {
    Reading,
    /// The bytes do not decode as an image.
    Failed,
    Ready(Arc<RenderImage>),
}

struct Kept {
    picture: Picture,
    /// The content the picture was decoded from: a file saved back from
    /// another app keeps its id.
    hash: Option<String>,
    fresh: bool,
    reading: bool,
    used: Instant,
}

pub(crate) struct Images {
    db: crate::db::Db,
    looks: HashMap<(ProjectId, AttachmentId), Looked>,
    pictures: HashMap<AttachmentId, Kept>,
    _sub: Subscription,
}

struct Hub(Entity<Images>);

impl Global for Hub {}

/// The window's images, `None` where there is no store (a test).
fn images(cx: &mut App) -> Option<Entity<Images>> {
    if let Some(hub) = cx.try_global::<Hub>() {
        return Some(hub.0.clone());
    }
    let ws = crate::attach_ui::hub(cx)?.read(cx).workspace();
    let db = ws.read(cx).db.clone();
    let images = cx.new(|cx: &mut Context<Images>| Images {
        db,
        looks: HashMap::new(),
        pictures: HashMap::new(),
        // Anything may have changed: what is shown stays, and is read again
        // where a frame still asks for it.
        _sub: cx.observe(&ws, |images, _, _| {
            images.looks.values_mut().for_each(|l| l.fresh = false);
            images.pictures.values_mut().for_each(|p| p.fresh = false);
        }),
    });
    cx.set_global(Hub(images.clone()));
    Some(images)
}

/// The file `id` names in `project`, with its owner's files.
fn find(store: &Store, project: ProjectId, id: AttachmentId) -> Found {
    let file = store.attachment(id).ok().filter(|f| f.project == project)?;
    let siblings = store
        .attachments(file.owner)
        .unwrap_or_else(|_| vec![file.clone()]);
    Some((file, siblings))
}

type Found = Option<(Attachment, Vec<Attachment>)>;

/// The file `id` names in `project`.
pub(crate) fn file(project: ProjectId, id: AttachmentId, cx: &mut App) -> Look {
    let Some(images) = images(cx) else {
        return Look::Missing;
    };
    images.update(cx, |images, cx| {
        let looked = images.looks.entry((project, id)).or_insert(Looked {
            look: Look::Reading,
            fresh: false,
            reading: false,
        });
        let now = looked.look.clone();
        if !looked.fresh && !looked.reading {
            looked.fresh = true;
            looked.reading = true;
            let task = images.db.run(cx, move |store| Ok(find(store, project, id)));
            cx.spawn(async move |images, cx| {
                let found = task.await.unwrap_or_default();
                let _ = images.update(cx, |images, cx| images.found(project, id, found, cx));
            })
            .detach();
        }
        now
    })
}

/// The picture of the image `file`, no larger than a page shows it.
pub(crate) fn picture(file: &Attachment, cx: &mut App) -> Picture {
    if file.kind != FileKind::Image {
        return Picture::Failed;
    }
    let Some(images) = images(cx) else {
        return Picture::Failed;
    };
    let id = file.id;
    images.update(cx, |images, cx| {
        let kept = images.pictures.entry(id).or_insert_with(|| Kept {
            picture: Picture::Reading,
            hash: None,
            fresh: false,
            reading: false,
            used: Instant::now(),
        });
        kept.used = Instant::now();
        let now = kept.picture.clone();
        if !kept.fresh && !kept.reading {
            kept.fresh = true;
            kept.reading = true;
            let hash = kept.hash.clone();
            let task = images.db.run(cx, move |store| content(store, id, hash));
            cx.spawn(async move |images, cx| {
                let content = task.await;
                let decoded = match content {
                    // As it was: nothing to decode.
                    Ok(None) => None,
                    Ok(Some((hash, bytes))) => {
                        let image = cx.background_spawn(async move { decode(&bytes) }).await;
                        Some((Some(hash), image))
                    }
                    Err(_) => Some((None, None)),
                };
                let _ = images.update(cx, |images, cx| images.decoded(id, decoded, cx));
            })
            .detach();
        }
        now
    })
}

/// Whether the content of `id` was read and is no image.
pub(crate) fn failed(id: AttachmentId, cx: &App) -> bool {
    cx.try_global::<Hub>().is_some_and(|hub| {
        let kept = hub.0.read(cx).pictures.get(&id);
        kept.is_some_and(|kept| matches!(kept.picture, Picture::Failed))
    })
}

/// The file's content when its hash is not `known`.
fn content(
    store: &Store,
    id: AttachmentId,
    known: Option<String>,
) -> acta_core::Result<Option<(String, Vec<u8>)>> {
    let hash = store.attachment_hash(id)?;
    if known.as_ref() == Some(&hash) {
        return Ok(None);
    }
    let mut bytes = Vec::new();
    // An unreadable content decodes as nothing: the line says so.
    let _ = store.read_attachment(id)?.read_to_end(&mut bytes);
    Ok(Some((hash, bytes)))
}

fn decode(bytes: &[u8]) -> Option<Arc<RenderImage>> {
    let image = acta_core::files::decode(bytes)?;
    let image = if image.width() > MAX_WIDTH || image.height() > MAX_HEIGHT {
        image.thumbnail(MAX_WIDTH, MAX_HEIGHT)
    } else {
        image
    };
    Some(crate::attach_ui::render_image(image))
}

impl Images {
    fn found(
        &mut self,
        project: ProjectId,
        id: AttachmentId,
        found: Found,
        cx: &mut Context<Self>,
    ) {
        let Some(looked) = self.looks.get_mut(&(project, id)) else {
            return;
        };
        looked.reading = false;
        let same = match (&looked.look, &found) {
            (Look::File(before), Some(now)) => **before == *now,
            (Look::Missing, None) => true,
            _ => false,
        };
        if !same {
            looked.look = found.map_or(Look::Missing, |f| Look::File(Rc::new(f)));
            cx.refresh_windows();
        }
    }

    fn decoded(
        &mut self,
        id: AttachmentId,
        decoded: Option<(Option<String>, Option<Arc<RenderImage>>)>,
        cx: &mut Context<Self>,
    ) {
        let Some(kept) = self.pictures.get_mut(&id) else {
            return;
        };
        kept.reading = false;
        let Some((hash, image)) = decoded else {
            return;
        };
        kept.hash = hash;
        let now = image.map_or(Picture::Failed, Picture::Ready);
        if let Picture::Ready(old) = std::mem::replace(&mut kept.picture, now) {
            cx.drop_image(old, None);
        }
        self.forget_old(cx);
        cx.refresh_windows();
    }

    /// Drops the pictures no frame draws any more, once they weigh.
    fn forget_old(&mut self, cx: &mut Context<Self>) {
        let mut bytes: usize = self.pictures.values().map(Kept::bytes).sum();
        if bytes <= KEEP_BYTES {
            return;
        }
        let mut old: Vec<(Instant, AttachmentId)> = self
            .pictures
            .iter()
            .filter(|(_, kept)| !kept.reading && kept.used.elapsed() > KEEP_FOR)
            .map(|(id, kept)| (kept.used, *id))
            .collect();
        old.sort_by_key(|(used, _)| *used);
        for (_, id) in old {
            if bytes <= KEEP_BYTES {
                break;
            }
            if let Some(kept) = self.pictures.remove(&id) {
                bytes -= kept.bytes();
                if let Picture::Ready(image) = kept.picture {
                    cx.drop_image(image, None);
                }
            }
        }
    }
}

impl Kept {
    fn bytes(&self) -> usize {
        match &self.picture {
            Picture::Ready(image) => {
                let size = image.size(0);
                size.width.0.max(0) as usize * size.height.0.max(0) as usize * 4
            }
            _ => 0,
        }
    }
}
