//! Where the page area is (docs/design/layout.md 4.2): a typed reference to a
//! page, and the back / forward history of the window.
//!
//! A route's key is what `preferences.json` may hold (docs/design/layout.md
//! 4.7): a record id or a fixed page key with its project id, never a title.

use acta_core::model::{
    ContactId, EpicId, KbId, Owner, ProjectId, TopicId, TranscriptId, VaultEntryId,
};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Route {
    Project(ProjectId),
    Epic(EpicId),
    Topic(TopicId),
    Inbox(ProjectId),
    Knowledge(ProjectId),
    /// A document or a memory in the reading view.
    Kb(KbId),
    Trash,
    Settings,
    /// The Keyboard shortcuts page (components-app.md 5).
    Shortcuts,
    /// The Questions page of a project, an epic or a topic
    /// (components-questions.md 5).
    Questions(Owner),
    /// The Contacts page and a contact's page (components-contacts.md 5).
    Contacts,
    Contact(ContactId),
    /// A meeting transcript's page (components-transcripts.md 5).
    Transcript(TranscriptId),
    /// The Vault page of all projects (`None`) or of a project, and an
    /// entry's page (components-vault.md 5).
    Vault(Option<ProjectId>),
    VaultEntry(VaultEntryId),
    /// A document made from a file and not saved yet (components-knowledge.md
    /// 5, New document from file): its number in this run, never saved.
    NewDoc(u32),
    /// The file viewer tab (components-repo.md 5.R.4): one, reused, never
    /// saved (its key does not parse back).
    Viewer,
}

impl Route {
    /// The stable key: `P-1`, `E-3`, `T-42`, `K-7`, `inbox:P-1`,
    /// `knowledge:P-1`, `trash`, `settings`.
    pub fn key(self) -> String {
        match self {
            Route::Project(id) => id.to_string(),
            Route::Epic(id) => id.to_string(),
            Route::Topic(id) => id.to_string(),
            Route::Kb(id) => id.to_string(),
            Route::Inbox(id) => format!("inbox:{id}"),
            Route::Knowledge(id) => format!("knowledge:{id}"),
            Route::Trash => "trash".into(),
            Route::Settings => "settings".into(),
            Route::Shortcuts => "shortcuts".into(),
            Route::Questions(owner) => format!("questions:{owner}"),
            Route::Contacts => "contacts".into(),
            Route::Contact(id) => id.to_string(),
            Route::Transcript(id) => id.to_string(),
            Route::Vault(None) => "vault".into(),
            Route::Vault(Some(id)) => format!("vault:{id}"),
            Route::VaultEntry(id) => id.to_string(),
            // Does not parse back: nothing of it outlives the run.
            Route::NewDoc(n) => format!("new-doc:{n}"),
            Route::Viewer => "viewer".into(),
        }
    }

    pub fn parse(key: &str) -> Option<Route> {
        if let Some(rest) = key.strip_prefix("inbox:") {
            return project_key(rest).map(Route::Inbox);
        }
        if let Some(rest) = key.strip_prefix("vault:") {
            return project_key(rest).map(|p| Route::Vault(Some(p)));
        }
        if let Some(rest) = key.strip_prefix("knowledge:") {
            return project_key(rest).map(Route::Knowledge);
        }
        if let Some(rest) = key.strip_prefix("questions:") {
            let owner = match rest.split_once('-')?.0 {
                "P" => Owner::Project(ProjectId::parse(rest)?),
                "E" => Owner::Epic(EpicId::parse(rest)?),
                "T" => Owner::Topic(TopicId::parse(rest)?),
                _ => return None,
            };
            return Some(Route::Questions(owner));
        }
        match key {
            "trash" => return Some(Route::Trash),
            "settings" => return Some(Route::Settings),
            "shortcuts" => return Some(Route::Shortcuts),
            "contacts" => return Some(Route::Contacts),
            "vault" => return Some(Route::Vault(None)),
            // The viewer tab comes back with Resume; what it showed is
            // kept in the encrypted database, never here.
            "viewer" => return Some(Route::Viewer),
            _ => {}
        }
        let (prefix, _) = key.split_once('-')?;
        match prefix {
            "P" => ProjectId::parse(key).map(Route::Project),
            "E" => EpicId::parse(key).map(Route::Epic),
            "T" => TopicId::parse(key).map(Route::Topic),
            "K" => KbId::parse(key).map(Route::Kb),
            "C" => ContactId::parse(key).map(Route::Contact),
            "R" => TranscriptId::parse(key).map(Route::Transcript),
            "V" => VaultEntryId::parse(key).map(Route::VaultEntry),
            _ => None,
        }
    }
}

/// Short ids parse leniently ("42" is P-42); a stored key must carry its
/// prefix so that a page of one kind never opens as another.
fn project_key(text: &str) -> Option<ProjectId> {
    text.strip_prefix("P-").and_then(|_| ProjectId::parse(text))
}

/// The history of the window's single page (docs/design/layout.md 4.4: with
/// one tab, navigating replaces the page, and back and forward walk it).
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct History {
    back: Vec<Route>,
    current: Option<Route>,
    forward: Vec<Route>,
}

/// Enough to go back a long way without growing without bound.
const MAX_HISTORY: usize = 100;

impl History {
    /// A new tab's history, on `route`.
    pub fn at(route: Route) -> History {
        History {
            current: Some(route),
            ..History::default()
        }
    }

    /// Every route of the tab: back, current and forward.
    pub fn routes(&self) -> impl Iterator<Item = Route> + '_ {
        self.back
            .iter()
            .chain(self.current.iter())
            .chain(self.forward.iter())
            .copied()
    }

    pub fn current(&self) -> Option<Route> {
        self.current
    }

    /// Open `route`: the current page goes on the back stack, forward is
    /// cleared. Opening the page already shown changes nothing.
    pub fn open(&mut self, route: Route) {
        if self.current == Some(route) {
            return;
        }
        if let Some(current) = self.current.replace(route) {
            self.back.push(current);
            if self.back.len() > MAX_HISTORY {
                self.back.remove(0);
            }
        }
        self.forward.clear();
    }

    /// Replace the current page without a history step (a page that no
    /// longer exists, or the first page of a run).
    pub fn replace(&mut self, route: Route) {
        self.current = Some(route);
    }

    /// Drop `route` everywhere: the page before it (else the one after)
    /// takes its place.
    pub fn forget(&mut self, route: Route) {
        self.back.retain(|r| *r != route);
        self.forward.retain(|r| *r != route);
        if self.current == Some(route) {
            self.current = self.back.pop().or_else(|| self.forward.pop());
        }
    }

    /// The page a next launch opens: the current one, or the one before a
    /// document that is not saved yet.
    pub fn kept(&self) -> Option<Route> {
        self.current
            .iter()
            .chain(self.back.iter().rev())
            .find(|r| !matches!(r, Route::NewDoc(_)))
            .copied()
    }

    pub fn can_go_back(&self) -> bool {
        !self.back.is_empty()
    }

    pub fn can_go_forward(&self) -> bool {
        !self.forward.is_empty()
    }

    pub fn back(&mut self) -> Option<Route> {
        let previous = self.back.pop()?;
        if let Some(current) = self.current.replace(previous) {
            self.forward.push(current);
        }
        Some(previous)
    }

    pub fn forward(&mut self) -> Option<Route> {
        let next = self.forward.pop()?;
        if let Some(current) = self.current.replace(next) {
            self.back.push(current);
        }
        Some(next)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keys_round_trip_and_carry_no_title() {
        let routes = [
            Route::Project(ProjectId(1)),
            Route::Epic(EpicId(3)),
            Route::Topic(TopicId(42)),
            Route::Kb(KbId(7)),
            Route::Inbox(ProjectId(2)),
            Route::Knowledge(ProjectId(2)),
            Route::Trash,
            Route::Settings,
            Route::Questions(Owner::Epic(EpicId(3))),
            Route::Questions(Owner::Project(ProjectId(1))),
            Route::Contacts,
            Route::Contact(ContactId(3)),
            Route::Transcript(TranscriptId(3)),
            Route::Vault(None),
            Route::Vault(Some(ProjectId(2))),
            Route::VaultEntry(VaultEntryId(12)),
        ];
        for route in routes {
            assert_eq!(Route::parse(&route.key()), Some(route), "{route:?}");
        }
        assert_eq!(Route::Topic(TopicId(42)).key(), "T-42");
        assert_eq!(Route::Inbox(ProjectId(2)).key(), "inbox:P-2");
        assert_eq!(Route::Transcript(TranscriptId(3)).key(), "R-3");
        assert_eq!(Route::Vault(Some(ProjectId(2))).key(), "vault:P-2");
        assert_eq!(Route::VaultEntry(VaultEntryId(12)).key(), "V-12");
    }

    #[test]
    fn malformed_keys_are_refused() {
        for key in [
            "",
            "42",
            "X-1",
            "T-",
            "T-0",
            "inbox:",
            "inbox:2",
            "inbox:T-2",
            "trash2",
            "questions:",
            "questions:Q-1",
            "questions:3",
            "R-",
            "R-0",
            "vault:2",
            "V-",
        ] {
            assert_eq!(Route::parse(key), None, "{key}");
        }
    }

    #[test]
    fn history_walks_back_and_forward_and_opening_clears_forward() {
        let a = Route::Topic(TopicId(1));
        let b = Route::Topic(TopicId(2));
        let c = Route::Epic(EpicId(1));
        let mut h = History::default();
        h.open(a);
        assert!(!h.can_go_back());
        h.open(b);
        h.open(b);
        assert_eq!(h.back(), Some(a));
        assert_eq!(h.current(), Some(a));
        assert!(h.can_go_forward());
        assert_eq!(h.forward(), Some(b));
        assert_eq!(h.back(), Some(a));
        h.open(c);
        assert!(!h.can_go_forward());
        assert_eq!(h.back(), Some(a));
        assert_eq!(h.back(), None);
    }

    #[test]
    fn history_is_bounded() {
        let mut h = History::default();
        for n in 1..=(MAX_HISTORY as i64 + 10) {
            h.open(Route::Topic(TopicId(n)));
        }
        let mut steps = 0;
        while h.back().is_some() {
            steps += 1;
        }
        assert_eq!(steps, MAX_HISTORY);
    }

    #[test]
    fn a_new_tab_starts_on_its_page_with_no_history() {
        let h = History::at(Route::Settings);
        assert_eq!(h.current(), Some(Route::Settings));
        assert!(!h.can_go_back() && !h.can_go_forward());
        assert_eq!(
            Route::parse(&Route::Shortcuts.key()),
            Some(Route::Shortcuts)
        );
    }

    #[test]
    fn a_document_not_saved_is_never_kept_and_leaves_the_history() {
        let page = Route::Knowledge(ProjectId(1));
        let new = Route::NewDoc(1);
        assert_eq!(Route::parse(&new.key()), None);
        let mut h = History::default();
        h.open(new);
        assert_eq!(h.kept(), None);
        h = History::default();
        h.open(page);
        h.open(new);
        assert_eq!((h.current(), h.kept()), (Some(new), Some(page)));
        h.forget(new);
        assert_eq!(h.current(), Some(page));
        assert!(!h.can_go_back() && !h.can_go_forward());
    }
}
