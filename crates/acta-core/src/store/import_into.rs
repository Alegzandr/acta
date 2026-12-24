//! "Into" (components-app.md 5, Import; ADR 0006): a file that holds one
//! project may put its epics and topics under another project of this
//! database. A record new here goes where the file says, its project
//! replaced by the chosen one, or into the project of the epic or topic it
//! belongs to; a record already here is updated in place and never moved.

use rusqlite::{Connection, OptionalExtension, params};

use super::Store;
use super::exchange::{Action, ExportFile, XProject, local_id, opt_id};
use crate::error::{Error, Result};
use crate::model::ProjectId;

/// Where a one-project file's records go when they are new here.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum ImportInto {
    /// Under the file's own project, created when it is not here.
    #[default]
    OwnProject,
    /// Under this live project; the file's own project is left out.
    Project(ProjectId),
}

/// What the preview's "Into" row offers.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ImportPlaces {
    /// The file's project: its title here when it is here, else the file's.
    pub own_title: String,
    /// That project, when it is here and not in the trash.
    pub own_here: Option<ProjectId>,
    /// Every other live project, in the tree's order.
    pub others: Vec<(ProjectId, String)>,
    /// The project that already holds the most of the file's epics and
    /// topics, else the file's own.
    pub default: ImportInto,
}

/// The one project of a handover or of a backup of one project; `None`
/// for a backup of everything, however few projects it holds.
fn only_project(f: &ExportFile) -> Option<&XProject> {
    match (f.project.as_deref(), f.projects.as_slice()) {
        (Some(uuid), [p]) if p.stamp.uuid == uuid => Some(p),
        _ => None,
    }
}

impl Store {
    /// The projects `file` may be imported into; `None` when it does not
    /// hold exactly one project.
    pub fn import_places(&self, file: &ExportFile) -> Result<Option<ImportPlaces>> {
        let Some(own) = only_project(file) else {
            return Ok(None);
        };
        let live = self.projects()?;
        let own_id: Option<i64> = self
            .conn
            .query_row(
                "SELECT id FROM projects WHERE uuid = ?1 AND deleted_at IS NULL",
                [&own.stamp.uuid],
                |r| r.get(0),
            )
            .optional()?;
        let own_here = own_id.map(ProjectId);
        let mut held = std::collections::HashMap::<i64, usize>::new();
        for (table, uuid) in (file.epics.iter().map(|e| ("epics", &e.stamp.uuid)))
            .chain(file.topics.iter().map(|t| ("topics", &t.stamp.uuid)))
        {
            let at: Option<i64> = self
                .conn
                .query_row(
                    &format!(
                        "SELECT project_id FROM {table} WHERE uuid = ?1 AND deleted_at IS NULL"
                    ),
                    [uuid],
                    |r| r.get(0),
                )
                .optional()?;
            if let Some(at) = at {
                *held.entry(at).or_default() += 1;
            }
        }
        // As many in two projects: the file's own first, then tree order.
        let mut best = (
            own_id
                .and_then(|id| held.get(&id).copied())
                .unwrap_or_default(),
            ImportInto::OwnProject,
        );
        let mut others = Vec::new();
        let mut own_title = own.title.clone();
        for p in live {
            if Some(p.id) == own_here {
                own_title = p.title;
                continue;
            }
            let n = held.get(&p.id.0).copied().unwrap_or_default();
            if n > best.0 {
                best = (n, ImportInto::Project(p.id));
            }
            others.push((p.id, p.title));
        }
        Ok(Some(ImportPlaces {
            own_title,
            own_here,
            others,
            default: best.1,
        }))
    }
}

/// The project, epic and topic a record belongs to, by local ids.
pub(super) type Owner = (i64, Option<i64>, Option<i64>);

/// How one import places records: as the file has them, or through "Into".
pub(super) struct Placing {
    /// Through "Into": what is already here stays where it is.
    in_place: bool,
    /// The file's project (its UUID) and the project chosen instead.
    chosen: Option<(String, i64)>,
}

impl Placing {
    /// As the file has them: a backup of everything, the CLI, a recovery.
    pub(super) fn as_filed() -> Placing {
        Placing {
            in_place: false,
            chosen: None,
        }
    }

    pub(super) fn into(tx: &Connection, f: &ExportFile, into: ImportInto) -> Result<Placing> {
        let own = only_project(f)
            .ok_or_else(|| Error::Invalid("the file does not hold exactly one project".into()))?;
        let chosen = match into {
            ImportInto::OwnProject => None,
            ImportInto::Project(p) => {
                let uuid: String = tx
                    .query_row(
                        "SELECT uuid FROM projects WHERE id = ?1 AND deleted_at IS NULL",
                        [p.0],
                        |r| r.get(0),
                    )
                    .optional()?
                    .ok_or_else(|| Error::NotFound(p.to_string()))?;
                (uuid != own.stamp.uuid).then(|| (own.stamp.uuid.clone(), p.0))
            }
        };
        Ok(Placing {
            in_place: true,
            chosen,
        })
    }

    pub(super) fn in_place(&self) -> bool {
        self.in_place
    }

    /// Another project was chosen: the file's own is not written.
    pub(super) fn leaves_project_out(&self) -> bool {
        self.chosen.is_some()
    }

    /// The local project the file's project `uuid` stands for.
    pub(super) fn project(&self, tx: &Connection, uuid: &str) -> Result<i64> {
        match &self.chosen {
            Some((own, id)) if own == uuid => Ok(*id),
            _ => local_id(tx, "projects", uuid),
        }
    }

    /// Where a row of `table` (one with project, epic and topic columns)
    /// belongs.
    pub(super) fn owner(
        &self,
        tx: &Connection,
        table: &str,
        action: &Action,
        project: &str,
        epic: &Option<String>,
        topic: &Option<String>,
    ) -> Result<Owner> {
        let epic = opt_id(tx, "epics", epic)?;
        let topic = opt_id(tx, "topics", topic)?;
        if self.in_place {
            if let Action::Update(l) = action {
                return Ok(tx.query_row(
                    &format!("SELECT project_id, epic_id, topic_id FROM {table} WHERE id = ?1"),
                    [l.id],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
                )?);
            }
            if let Some(p) = self.project_above(tx, epic, topic)? {
                return Ok((p, epic, topic));
            }
        }
        Ok((self.project(tx, project)?, epic, topic))
    }

    /// The project and epic of a topic.
    pub(super) fn topic_owner(
        &self,
        tx: &Connection,
        action: &Action,
        project: &str,
        epic: &Option<String>,
    ) -> Result<(i64, Option<i64>)> {
        let epic = opt_id(tx, "epics", epic)?;
        if self.in_place {
            if let Action::Update(l) = action {
                return Ok(tx.query_row(
                    "SELECT project_id, epic_id FROM topics WHERE id = ?1",
                    [l.id],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )?);
            }
            if let Some(p) = self.project_above(tx, epic, None)? {
                return Ok((p, epic));
            }
        }
        Ok((self.project(tx, project)?, epic))
    }

    /// The level of a contact or a vault entry: an epic, a project, or
    /// every project.
    pub(super) fn level(
        &self,
        tx: &Connection,
        table: &str,
        action: &Action,
        project: &Option<String>,
        epic: &Option<String>,
    ) -> Result<(Option<i64>, Option<i64>)> {
        if self.in_place
            && let Action::Update(l) = action
        {
            return Ok(tx.query_row(
                &format!("SELECT project_id, epic_id FROM {table} WHERE id = ?1"),
                [l.id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )?);
        }
        let epic = opt_id(tx, "epics", epic)?.filter(|_| project.is_some());
        let project = match project {
            Some(p) => Some(
                match self
                    .project_above(tx, epic, None)?
                    .filter(|_| self.in_place)
                {
                    Some(above) => above,
                    None => self.project(tx, p)?,
                },
            ),
            None => None,
        };
        Ok((project, epic))
    }

    /// The project of the topic, else of the epic.
    pub(super) fn project_above(
        &self,
        tx: &Connection,
        epic: Option<i64>,
        topic: Option<i64>,
    ) -> Result<Option<i64>> {
        let (table, id) = match (topic, epic) {
            (Some(t), _) => ("topics", t),
            (None, Some(e)) => ("epics", e),
            (None, None) => return Ok(None),
        };
        Ok(Some(tx.query_row(
            &format!("SELECT project_id FROM {table} WHERE id = ?1"),
            [id],
            |r| r.get(0),
        )?))
    }

    /// The position of a row: its own when it is already here and stays in
    /// place, else the file's.
    pub(super) fn position(
        &self,
        tx: &Connection,
        table: &str,
        action: &Action,
        filed: i64,
    ) -> Result<i64> {
        match action {
            Action::Update(l) if self.in_place => Ok(tx.query_row(
                &format!("SELECT position FROM {table} WHERE id = ?1"),
                params![l.id],
                |r| r.get(0),
            )?),
            _ => Ok(filed),
        }
    }

    /// What to add to the file's position for a row of `table` new at the
    /// chosen project's own level: after what that project already holds.
    /// `level` narrows to that level's rows.
    pub(super) fn after(&self, tx: &Connection, table: &str, level: &str) -> Result<i64> {
        let Some((_, project)) = &self.chosen else {
            return Ok(0);
        };
        Ok(tx.query_row(
            &format!(
                "SELECT coalesce(max(position) + 1, 0) FROM {table} WHERE project_id = ?1{level}"
            ),
            [project],
            |r| r.get(0),
        )?)
    }
}
