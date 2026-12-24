//! The app's side of Acta's network settings (ADR 0019): the stored proxy
//! and its vault password handed to `acta_core::net`, and the environment
//! of the terminal's sessions.

use std::path::Path;

use acta_core::model::VaultEntryId;
use acta_core::net::{self, ProxyMode, ProxySettings, certs, settings};
use acta_core::store::Store;
use acta_core::vault::SecretField;
use gpui::{Context, Task, actions};

use crate::workspace::Workspace;

actions!(
    acta_network,
    [
        /// "Settings › Network" beside a failure elsewhere.
        OpenNetworkSettings
    ]
);

/// What the workspace knows of the network, reloaded with the tree.
#[derive(Default)]
pub struct NetworkSide {
    pub settings: ProxySettings,
    /// The vault entry for the manual proxy's password.
    pub entry: Option<ProxyEntry>,
    _password: Option<Task<()>>,
}

/// The vault entry of the proxy, as Settings shows it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ProxyEntry {
    pub id: VaultEntryId,
    pub title: String,
    pub has_password: bool,
}

/// The stored settings and the proxy's entry, handed to every request to
/// come. Stores whether a password is kept when that changed. Off the UI
/// thread.
pub fn load(store: &mut Store) -> acta_core::Result<(ProxySettings, Option<ProxyEntry>)> {
    let settings = ProxySettings::current(store)?;
    let entry = settings.entry(store)?.map(|e| ProxyEntry {
        id: e.id,
        has_password: e.has(&SecretField::Password),
        title: e.title,
    });
    settings::refresh_marker(store, &settings);
    Ok((settings, entry))
}

/// The database is open: the system's certificates are exported beside it,
/// in the background, for the sessions to come.
pub fn opened(data_dir: &Path) {
    certs::keep_in(data_dir);
    let spawned = std::thread::Builder::new()
        .name("acta-certs".into())
        .spawn(|| {
            certs::exported();
        });
    if spawned.is_err() {
        crate::log::line("net: could not start the certificates' export");
    }
}

/// Adds the proxy and the system's certificates to a session's environment,
/// where the person's own has none. May wait on the system: off the UI
/// thread.
pub fn add_to(env: &mut Vec<(String, String)>) {
    env.extend(net::terminal_env(certs::exported().as_deref()));
}

impl Workspace {
    /// The settings as just read or changed.
    pub fn network_loaded(
        &mut self,
        settings: ProxySettings,
        entry: Option<ProxyEntry>,
        cx: &mut Context<Self>,
    ) {
        net::configure(settings.clone());
        self.network.settings = settings;
        self.network.entry = entry;
        self.sync_proxy_password(cx);
    }

    /// Hands over the proxy's password while the vault is unlocked, and
    /// takes it back when it is not.
    pub fn sync_proxy_password(&mut self, cx: &mut Context<Self>) {
        let side = &self.network;
        let wanted = side.settings.mode == ProxyMode::Manual;
        let (Some(key), Some(entry), true) = (self.vault.lock.key(), &side.entry, wanted) else {
            net::set_password(None, None);
            self.network._password = None;
            return;
        };
        let (entry, address) = (entry.id, side.settings.address.clone());
        let epoch = self.vault.lock.epoch;
        let read = self.db.run(cx, move |store| {
            key.secret(store, entry, &SecretField::Password)
        });
        self.network._password = Some(cx.spawn(async move |ws, cx| {
            let password = read.await.ok().flatten();
            let _ = ws.update(cx, |ws, _| {
                if ws.vault.lock.epoch == epoch {
                    net::set_password(address.as_deref(), password);
                }
            });
        }));
    }
}
