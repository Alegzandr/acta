//! Generated from the copy catalogue of docs/design/catalogue.md 10.4 (every row, in
//! table order). Edit docs/design/catalogue.md first, then this file; the tests in
//! `i18n` check the two agree.
//!
//! Typography is applied here, not in the table: U+2026 for "...", the
//! typographic apostrophe, and in French U+00A0 before :, U+202F before
//! ; ! ? » and after « and before units; in both languages "Co-Authored-By"
//! takes non-breaking hyphens (U+2011), so the trailer's name never wraps.

use super::{Msg, p, p_by, t};

catalogue! {
    CommonCancel "common.cancel" {
        en: t("Cancel"),
        fr: t("Annuler"),
    }
    CommonClose "common.close" {
        en: t("Close"),
        fr: t("Fermer"),
    }
    CommonUndo "common.undo" {
        en: t("Undo"),
        fr: t("Annuler"),
    }
    CommonRetry "common.retry" {
        en: t("Retry"),
        fr: t("Réessayer"),
    }
    CommonTryAgain "common.try_again" {
        en: t("Try again"),
        fr: t("Réessayer"),
    }
    CommonEdit "common.edit" {
        en: t("Edit"),
        fr: t("Modifier"),
    }
    CommonDelete "common.delete" {
        en: t("Delete"),
        fr: t("Supprimer"),
    }
    CommonRestore "common.restore" {
        en: t("Restore"),
        fr: t("Restaurer"),
    }
    CommonDismiss "common.dismiss" {
        en: t("Dismiss"),
        fr: t("Ignorer"),
    }
    CommonGotIt "common.got_it" {
        en: t("Got it"),
        fr: t("Compris"),
    }
    CommonCopied "common.copied" {
        en: t("Copied"),
        fr: t("Copié"),
    }
    CommonSave "common.save" {
        en: t("Save"),
        fr: t("Enregistrer"),
    }
    CommonOpen "common.open" {
        en: t("Open"),
        fr: t("Ouvrir"),
    }
    CommonMove "common.move" {
        en: t("Move"),
        fr: t("Déplacer"),
    }
    CommonHistory "common.history" {
        en: t("History"),
        fr: t("Historique"),
    }
    CommonDetails "common.details" {
        en: t("Details"),
        fr: t("Détails"),
    }
    CommonNone "common.none" {
        en: t("None"),
        fr: t("Aucun"),
    }
    CommonSearch "common.search" {
        en: t("Search"),
        fr: t("Rechercher"),
    }
    CommonClear "common.clear" {
        en: t("Clear"),
        fr: t("Effacer"),
    }
    CommonOpening "common.opening" {
        en: t("Opening\u{2026}"),
        fr: t("Ouverture\u{2026}"),
    }
    PageLoadFailed "page.load_failed" {
        en: t("Could not open this page"),
        fr: t("Impossible d\u{2019}ouvrir cette page"),
    }
    PageLoadFailedBody "page.load_failed_body" {
        en: t("Acta could not read it from its database. Try again; if it keeps failing, Show the log says why."),
        fr: t("Acta n\u{2019}a pas pu la lire dans sa base de données. Réessayez\u{202f}; si l\u{2019}échec persiste, Afficher le journal en donne la raison."),
    }
    CommonChecking "common.checking" {
        en: t("Checking\u{2026}"),
        fr: t("Vérification\u{2026}"),
    }
    CommonShowAll "common.show_all" {
        en: t("Show all"),
        fr: t("Tout afficher"),
    }
    CommonShowAllN "common.show_all_n" {
        en: t("Show all {n}"),
        fr: t("Tout afficher ({n})"),
    }
    CommonBy "common.by" {
        en: t("{when} by {author}"),
        fr: t("{when} par {author}"),
    }
    TimeNow "time.now" {
        en: t("just now"),
        fr: t("à l\u{2019}instant"),
    }
    TimeMinutes "time.minutes" {
        en: t("{n} min ago"),
        fr: t("il y a {n} min"),
    }
    TimeHours "time.hours" {
        en: t("{n} h ago"),
        fr: t("il y a {n} h"),
    }
    TimeYesterday "time.yesterday" {
        en: t("yesterday {time}"),
        fr: t("hier à {time}"),
    }
    TimeWeekday "time.weekday" {
        en: t("{weekday} {time}"),
        fr: t("{weekday} à {time}"),
    }
    TimeDate "time.date" {
        en: t("{date}"),
        fr: t("le {date}"),
    }
    TimeDatetime "time.datetime" {
        en: t("{date}, {time}"),
        fr: t("{date} à {time}"),
    }
    TimeToday "time.today" {
        en: t("today, {time}"),
        fr: t("aujourd\u{2019}hui à {time}"),
    }
    TimeTodayWord "time.today_word" {
        en: t("today"),
        fr: t("aujourd\u{2019}hui"),
    }
    TimeDays "time.days" {
        en: p("{n} day ago", "{n} days ago"),
        fr: p("il y a {n} jour", "il y a {n} jours"),
    }
    TimeShortYesterday "time.short.yesterday" {
        en: t("Yesterday"),
        fr: t("Hier"),
    }
    CountProjects "count.projects" {
        en: p("{n} project", "{n} projects"),
        fr: p("{n} projet", "{n} projets"),
    }
    CountTopics "count.topics" {
        en: p("{n} topic", "{n} topics"),
        fr: p("{n} sujet", "{n} sujets"),
    }
    CountItems "count.items" {
        en: p("{n} item", "{n} items"),
        fr: p("{n} élément", "{n} éléments"),
    }
    CountNotes "count.notes" {
        en: p("{n} note", "{n} notes"),
        fr: p("{n} note", "{n} notes"),
    }
    CountDocuments "count.documents" {
        en: p("{n} document", "{n} documents"),
        fr: p("{n} document", "{n} documents"),
    }
    CountMemories "count.memories" {
        en: p("{n} memory", "{n} memories"),
        fr: p("{n} mémoire", "{n} mémoires"),
    }
    CountFiles "count.files" {
        en: p("{n} file", "{n} files"),
        fr: p("{n} fichier", "{n} fichiers"),
    }
    CountContacts "count.contacts" {
        en: p("{n} contact", "{n} contacts"),
        fr: p("{n} contact", "{n} contacts"),
    }
    TreeInbox "tree.inbox" {
        en: t("Inbox"),
        fr: t("Boîte de réception"),
    }
    TreeKnowledge "tree.knowledge" {
        en: t("Knowledge"),
        fr: t("Connaissances"),
    }
    TreeTrash "tree.trash" {
        en: t("Trash"),
        fr: t("Corbeille"),
    }
    TreeSettings "tree.settings" {
        en: t("Settings"),
        fr: t("Paramètres"),
    }
    TreeClosed "tree.closed" {
        en: t("{n} closed"),
        fr: t("{n} clos"),
    }
    TreeNoEpic "tree.no_epic" {
        en: t("No epic"),
        fr: t("Sans epic"),
    }
    TreeRename "tree.rename" {
        en: t("Rename"),
        fr: t("Renommer"),
    }
    TreeSetStatus "tree.set_status" {
        en: t("Set status"),
        fr: t("Changer le statut"),
    }
    TreeMoveEpic "tree.move_epic" {
        en: t("Move to epic"),
        fr: t("Déplacer vers un epic"),
    }
    TreeUnread "tree.unread" {
        en: t("New changes by Claude Code"),
        fr: t("Nouvelles modifications de Claude Code"),
    }
    TreeEmpty "tree.empty" {
        en: t("No projects yet."),
        fr: t("Aucun projet pour l\u{2019}instant."),
    }
    TreeCollapseAll "tree.collapse_all" {
        en: t("Collapse all"),
        fr: t("Tout replier"),
    }
    StatusDraft "status.draft" {
        en: t("Draft"),
        fr: t("Brouillon"),
    }
    StatusPlanned "status.planned" {
        en: t("Planned"),
        fr: t("Prévu"),
    }
    StatusActive "status.active" {
        en: t("Active"),
        fr: t("En cours"),
    }
    StatusBlocked "status.blocked" {
        en: t("Blocked"),
        fr: t("Bloqué"),
    }
    StatusDone "status.done" {
        en: t("Done"),
        fr: t("Terminé"),
    }
    StatusDropped "status.dropped" {
        en: t("Dropped"),
        fr: t("Abandonné"),
    }
    EventStatus "event.status" {
        en: t("{author} set status to {status}"),
        fr: t("{author} a passé le statut à «\u{202f}{status}\u{202f}»"),
    }
    EventDueSet "event.due_set" {
        en: t("{author} set the due date to {date}"),
        fr: t("{author} a fixé l\u{2019}échéance au {date}"),
    }
    EventDueCleared "event.due_cleared" {
        en: t("{author} cleared the due date"),
        fr: t("{author} a supprimé l\u{2019}échéance"),
    }
    EventReportSet "event.report_set" {
        en: t("{author} noted to report to {name}"),
        fr: t("{author} a noté de rapporter à : {name}"),
    }
    EventReported "event.reported" {
        en: t("{author} marked it reported to {name}"),
        fr: t("{author} l’a marqué comme rapporté à : {name}"),
    }
    EventReportUnmarked "event.report_unmarked" {
        en: t("{author} marked it not reported"),
        fr: t("{author} l’a marqué comme non rapporté"),
    }
    EventReportCleared "event.report_cleared" {
        en: t("{author} removed Report to"),
        fr: t("{author} a retiré « À rapporter à »"),
    }
    PropStatus "prop.status" {
        en: t("Status"),
        fr: t("Statut"),
    }
    PropEpic "prop.epic" {
        en: t("Epic"),
        fr: t("Epic"),
    }
    PropFolders "prop.folders" {
        en: t("Folders"),
        fr: t("Dossiers"),
    }
    PropProgress "prop.progress" {
        en: t("Progress"),
        fr: t("Avancement"),
    }
    PropKind "prop.kind" {
        en: t("Kind"),
        fr: t("Nature"),
    }
    PropLevel "prop.level" {
        en: t("Level"),
        fr: t("Niveau"),
    }
    PropDue "prop.due" {
        en: t("Due"),
        fr: t("Échéance"),
    }
    PropReportTo "prop.report_to" {
        en: t("Report to"),
        fr: t("À rapporter à"),
    }
    PropAddDue "prop.add_due" {
        en: t("Due date"),
        fr: t("Échéance"),
    }
    PropAddReportTo "prop.add_report_to" {
        en: t("Report to"),
        fr: t("À rapporter à"),
    }
    MetaRecord "meta.record" {
        en: t("{id} \u{b7} Updated {when} by {author}"),
        fr: t("{id} \u{b7} Modifié {when} par {author}"),
    }
    MetaUpdated "meta.updated" {
        en: t("Updated {when} by {author}"),
        fr: t("Modifié {when} par {author}"),
    }
    MetaCopyId "meta.copy_id" {
        en: t("Copy id"),
        fr: t("Copier l\u{2019}identifiant"),
    }
    DueNone "due.none" {
        en: t("None"),
        fr: t("Aucune"),
    }
    DueToday "due.today" {
        en: t("Today"),
        fr: t("Aujourd\u{2019}hui"),
    }
    DueTomorrow "due.tomorrow" {
        en: t("Tomorrow"),
        fr: t("Demain"),
    }
    DueInDays "due.in_days" {
        en: p("In {n} day", "In {n} days"),
        fr: p("Dans {n} jour", "Dans {n} jours"),
    }
    DueOverdue "due.overdue" {
        en: p("Overdue by {n} day", "Overdue by {n} days"),
        fr: p("En retard de {n} jour", "En retard de {n} jours"),
    }
    DueTipToday "due.tip.today" {
        en: t("Due today"),
        fr: t("Échéance aujourd\u{2019}hui"),
    }
    DueTipTomorrow "due.tip.tomorrow" {
        en: t("Due tomorrow"),
        fr: t("Échéance demain"),
    }
    DueTipInDays "due.tip.in_days" {
        en: p("Due {date}, in {n} day", "Due {date}, in {n} days"),
        fr: p("Échéance le {date}, dans {n} jour", "Échéance le {date}, dans {n} jours"),
    }
    DueTipOverdue "due.tip.overdue" {
        en: p("Overdue by {n} day, due {date}", "Overdue by {n} days, due {date}"),
        fr: p("En retard de {n} jour, échéance le {date}", "En retard de {n} jours, échéance le {date}"),
    }
    DueTipDate "due.tip.date" {
        en: t("Due {date}"),
        fr: t("Échéance le {date}"),
    }
    DuePickerPlaceholder "due.picker.placeholder" {
        en: t("fri, in 3d, 15/12, 2026-12-15"),
        fr: t("ven., dans 3 j, 15/12, 2026-12-15"),
    }
    DuePickerInvalid "due.picker.invalid" {
        en: t("Not a date. Try fri, in 3d, 15/12 or 2026-12-15."),
        fr: t("Date non reconnue. Essayez ven., dans 3 j, 15/12 ou 2026-12-15."),
    }
    DuePickerRange "due.picker.range" {
        en: t("Choose a date between 2000 and 2099."),
        fr: t("Choisissez une date entre 2000 et 2099."),
    }
    DuePickerNone "due.picker.none" {
        en: t("No due date"),
        fr: t("Aucune échéance"),
    }
    DuePickerPrev "due.picker.prev" {
        en: t("Previous month"),
        fr: t("Mois précédent"),
    }
    DuePickerNext "due.picker.next" {
        en: t("Next month"),
        fr: t("Mois suivant"),
    }
    PropProgressValue "prop.progress.value" {
        en: p_by("total", "{done} of {total} topic done", "{done} of {total} topics done"),
        fr: p_by("done", "{done} sujet terminé sur {total}", "{done} sujets terminés sur {total}"),
    }
    ProgressNone "progress.none" {
        en: t("No topics yet"),
        fr: t("Aucun sujet"),
    }
    KindDocument "kind.document" {
        en: t("Document"),
        fr: t("Document"),
    }
    KindMemory "kind.memory" {
        en: t("Memory"),
        fr: t("Mémoire"),
    }
    LevelProject "level.project" {
        en: t("Project {name}"),
        fr: t("Projet {name}"),
    }
    LevelEpic "level.epic" {
        en: t("Epic {name}"),
        fr: t("Epic {name}"),
    }
    LevelTopic "level.topic" {
        en: t("Topic {name}"),
        fr: t("Sujet {name}"),
    }
    SectionState "section.state" {
        en: t("Current state"),
        fr: t("État actuel"),
    }
    SectionDescription "section.description" {
        en: t("Description"),
        fr: t("Description"),
    }
    SectionQuestions "section.questions" {
        en: t("Questions"),
        fr: t("Questions"),
    }
    SectionKnowledge "section.knowledge" {
        en: t("Knowledge"),
        fr: t("Connaissances"),
    }
    OverviewTitle "overview.title" {
        en: t("Overview"),
        fr: t("Vue d\u{2019}ensemble"),
    }
    OverviewClear "overview.clear" {
        en: t("Nothing needs attention."),
        fr: t("Rien ne demande votre attention."),
    }
    OverviewMore "overview.more" {
        en: t("More"),
        fr: t("Plus"),
    }
    OverviewLess "overview.less" {
        en: t("Less"),
        fr: t("Moins"),
    }
    OverviewAttention "overview.attention" {
        en: t("Needs attention"),
        fr: t("À traiter"),
    }
    OverviewBlocked "overview.blocked" {
        en: p("{n} blocked topic", "{n} blocked topics"),
        fr: p("{n} sujet bloqué", "{n} sujets bloqués"),
    }
    OverviewOverdue "overview.overdue" {
        en: p("{n} overdue topic", "{n} overdue topics"),
        fr: p("{n} sujet en retard", "{n} sujets en retard"),
    }
    OverviewIdle "overview.idle" {
        en: p("{n} active topic idle for 7 days", "{n} active topics idle for 7 days"),
        fr: p("{n} sujet en cours inactif depuis 7 jours", "{n} sujets en cours inactifs depuis 7 jours"),
    }
    OverviewInbox "overview.inbox" {
        en: p("{n} note in the inbox for {days} days", "{n} notes in the inbox, oldest {days} days"),
        fr: p("{n} note dans la boîte de réception depuis {days} jours", "{n} notes dans la boîte de réception, la plus ancienne depuis {days} jours"),
    }
    OverviewCerts "overview.certs" {
        en: p("{n} certificate expires within 30 days", "{n} certificates expire within 30 days"),
        fr: p("{n} certificat expire dans les 30 jours", "{n} certificats expirent dans les 30 jours"),
    }
    OverviewCertsExpired "overview.certs_expired" {
        en: p("{n} certificate expired or expiring", "{n} certificates expired or expiring"),
        fr: p("{n} certificat expiré ou bientôt expiré", "{n} certificats expirés ou bientôt expirés"),
    }
    OverviewWeek "overview.week" {
        en: t("Last 7 days"),
        fr: t("7 derniers jours"),
    }
    OverviewWeekDone "overview.week.done" {
        en: p("{n} topic done", "{n} topics done"),
        fr: p("{n} sujet terminé", "{n} sujets terminés"),
    }
    OverviewWeekDecisions "overview.week.decisions" {
        en: p("{n} decision", "{n} decisions"),
        fr: p("{n} décision", "{n} décisions"),
    }
    OverviewWeekNew "overview.week.new" {
        en: p("{n} new topic", "{n} new topics"),
        fr: p("{n} nouveau sujet", "{n} nouveaux sujets"),
    }
    OverviewWeekNone "overview.week.none" {
        en: t("Nothing done, decided or opened this week. Last activity {when}."),
        fr: t("Rien de terminé, décidé ni ouvert cette semaine. Dernière activité {when}."),
    }
    OverviewEpics "overview.epics" {
        en: t("Epics"),
        fr: t("Epics"),
    }
    OverviewEpicsMore "overview.epics.more" {
        en: p("{n} more epic", "{n} more epics"),
        fr: p("{n} autre epic", "{n} autres epics"),
    }
    OverviewEpicsComplete "overview.epics.complete" {
        en: p("{n} complete epic", "{n} complete epics"),
        fr: p("{n} epic terminé", "{n} epics terminés"),
    }
    OverviewToCheck "overview.to_check" {
        en: p("{n} memory to check", "{n} memories to check"),
        fr: p("{n} mémoire à vérifier", "{n} mémoires à vérifier"),
    }
    OverviewQuestionsLate "overview.questions_late" {
        en: p("{n} question past its answer date", "{n} questions past their answer date"),
        fr: p("{n} question dont la date de réponse est passée", "{n} questions dont la date de réponse est passée"),
    }
    SectionTimeline "section.timeline" {
        en: t("Timeline"),
        fr: t("Journal"),
    }
    ResumeSessionsSkipped "resume.sessions_skipped" {
        en: t("Claude Code sessions were not restarted: Acta stopped while restarting them last time."),
        fr: t("Les sessions Claude Code n’ont pas été relancées\u{a0}: Acta s’est arrêté pendant leur relance la dernière fois."),
    }
    SectionTopics "section.topics" {
        en: t("Topics"),
        fr: t("Sujets"),
    }
    SectionFold "section.fold" {
        en: t("Collapse {section}"),
        fr: t("Replier «\u{202f}{section}\u{202f}»"),
    }
    SectionUnfold "section.unfold" {
        en: t("Expand {section}"),
        fr: t("Déplier «\u{202f}{section}\u{202f}»"),
    }
    SectionCountEntries "section.count.entries" {
        en: p("{n} entry", "{n} entries"),
        fr: p("{n} entrée", "{n} entrées"),
    }
    StateUpdated "state.updated" {
        en: t("Updated {when} by {author}"),
        fr: t("Modifié {when} par {author}"),
    }
    StateEmpty "state.empty" {
        en: t("Claude Code writes where this stands as it works."),
        fr: t("Claude Code indique ici où en est le travail, au fil de l\u{2019}avancement."),
    }
    TimelineAll "timeline.all" {
        en: t("All"),
        fr: t("Tout"),
    }
    EntryProgress "entry.progress" {
        en: t("Progress"),
        fr: t("Avancement"),
    }
    EntryDecision "entry.decision" {
        en: t("Decision"),
        fr: t("Décision"),
    }
    EntryDecisions "entry.decisions" {
        en: t("Decisions"),
        fr: t("Décisions"),
    }
    EntryDiscussion "entry.discussion" {
        en: t("Discussion"),
        fr: t("Discussion"),
    }
    ComposerHint "composer.hint" {
        en: t("{keys} to save"),
        fr: t("{keys} pour enregistrer"),
    }
    CaptureAnswerChip "capture.answer_chip" {
        en: t("Answer to {id}"),
        fr: t("Réponse à {id}"),
    }
    TimelineNew "timeline.new" {
        en: p("{n} new entry", "{n} new entries"),
        fr: p("{n} nouvelle entrée", "{n} nouvelles entrées"),
    }
    TimelineEmpty "timeline.empty" {
        en: t("No entries yet. Claude Code logs progress here as it works."),
        fr: t("Aucune entrée pour l\u{2019}instant. Claude Code consigne ici l\u{2019}avancement au fil du travail."),
    }
    EntryCopyMarkdown "entry.copy_markdown" {
        en: t("Copy as Markdown"),
        fr: t("Copier en Markdown"),
    }
    EntryChangeType "entry.change_type" {
        en: t("Change type"),
        fr: t("Changer le type"),
    }
    EntryEdited "entry.edited" {
        en: t("edited"),
        fr: t("modifiée"),
    }
    EntryEditedBy "entry.edited_by" {
        en: t("edited by {name}"),
        fr: t("modifiée par {name}"),
    }
    ConflictNotice "conflict.notice" {
        en: t("Claude Code changed this while you were editing."),
        fr: t("Claude Code a modifié ceci pendant que vous écriviez."),
    }
    ConflictTheirs "conflict.theirs" {
        en: t("Show theirs"),
        fr: t("Voir sa version"),
    }
    ConflictMine "conflict.mine" {
        en: t("Keep mine"),
        fr: t("Garder la mienne"),
    }
    DeletedNotice "deleted.notice" {
        en: t("This topic was deleted by Claude Code."),
        fr: t("Ce sujet a été supprimé par Claude Code."),
    }
    DeletedRestore "deleted.restore" {
        en: t("Restore"),
        fr: t("Restaurer"),
    }
    TopicNew "topic.new" {
        en: t("New topic"),
        fr: t("Nouveau sujet"),
    }
    TopicNeedsTitle "topic.needs_title" {
        en: t("A topic needs a title."),
        fr: t("Un sujet doit avoir un titre."),
    }
    TopicDeleted "topic.deleted" {
        en: t("Topic deleted."),
        fr: t("Sujet supprimé."),
    }
    AuthorYou "author.you" {
        en: t("You"),
        fr: t("Vous"),
    }
    KbDeleted "kb.deleted" {
        en: t("Deleted from knowledge."),
        fr: t("Supprimé des connaissances."),
    }
    NoteDeleted "note.deleted" {
        en: t("Note deleted."),
        fr: t("Note supprimée."),
    }
    EntryDeleted "entry.deleted" {
        en: t("Entry deleted."),
        fr: t("Entrée supprimée."),
    }
    EpicDeleted "epic.deleted" {
        en: t("Epic deleted."),
        fr: t("Epic supprimé."),
    }
    ProjectDeleted "project.deleted" {
        en: t("Project deleted."),
        fr: t("Projet supprimé."),
    }
    TopicRestored "topic.restored" {
        en: t("Topic restored."),
        fr: t("Sujet restauré."),
    }
    TopicEmptyProject "topic.empty_project" {
        en: t("Capture a note, or create a topic."),
        fr: t("Saisissez une note ou créez un sujet."),
    }
    TopicEmptyHeading "topic.empty.heading" {
        en: t("No topics yet"),
        fr: t("Aucun sujet pour l’instant"),
    }
    ErrorSaveEntry "error.save_entry" {
        en: t("Could not save the entry. The database is locked by another process."),
        fr: t("Impossible d\u{2019}enregistrer l\u{2019}entrée. La base de données est verrouillée par un autre processus."),
    }
    ErrorSave "error.save" {
        en: t("Could not save the change. Try again."),
        fr: t("Impossible d\u{2019}enregistrer la modification. Réessayez."),
    }
    UndoChanged "undo.changed" {
        en: t("Not undone: it was changed since."),
        fr: t("Non annulé\u{a0}: cela a été modifié depuis."),
    }
    RedoChanged "redo.changed" {
        en: t("Not redone: it was changed since."),
        fr: t("Non rétabli\u{a0}: cela a été modifié depuis."),
    }
    TableCount "table.count" {
        en: p("{n} topic", "{n} topics"),
        fr: p("{n} sujet", "{n} sujets"),
    }
    TableFilterOpen "table.filter.open" {
        en: t("Open"),
        fr: t("Ouverts"),
    }
    TableFilterAll "table.filter.all" {
        en: t("All"),
        fr: t("Tous"),
    }
    TableFilterClosed "table.filter.closed" {
        en: t("Closed"),
        fr: t("Clos"),
    }
    TableTitle "table.title" {
        en: t("Title"),
        fr: t("Titre"),
    }
    TableEntries "table.entries" {
        en: t("Entries"),
        fr: t("Entrées"),
    }
    TableUpdated "table.updated" {
        en: t("Updated"),
        fr: t("Modifié"),
    }
    TableReset "table.reset" {
        en: t("Reset order"),
        fr: t("Rétablir l\u{2019}ordre"),
    }
    TableDue "table.due" {
        en: t("Due"),
        fr: t("Échéance"),
    }
    TableQuestions "table.questions" {
        en: t("Questions"),
        fr: t("Questions"),
    }
    TableQuestionsTip "table.questions_tip" {
        en: p("{n} open question", "{n} open questions"),
        fr: p("{n} question en suspens", "{n} questions en suspens"),
    }
    TableQuestionsTipOverdue "table.questions_tip_overdue" {
        en: p("1 open question, overdue", "{n} open questions, {late} overdue"),
        fr: p("1 question en suspens, en retard", "{n} questions en suspens, dont {late} en retard"),
    }
    TableReportTo "table.report_to" {
        en: t("Report to"),
        fr: t("À rapporter à"),
    }
    TableFilterOverdue "table.filter.overdue" {
        en: t("Overdue"),
        fr: t("En retard"),
    }
    TableFilterWeek "table.filter.week" {
        en: t("Next 7 days"),
        fr: t("7 prochains jours"),
    }
    FilterBlocked "filter.blocked" {
        en: t("Blocked"),
        fr: t("Bloqués"),
    }
    FilterIdle "filter.idle" {
        en: t("No activity for 7 days"),
        fr: t("Sans activité depuis 7 jours"),
    }
    FilterDoneWeek "filter.done_week" {
        en: t("Done in the last 7 days"),
        fr: t("Terminés ces 7 derniers jours"),
    }
    FilterDecidedWeek "filter.decided_week" {
        en: t("Decided in the last 7 days"),
        fr: t("Décidés ces 7 derniers jours"),
    }
    FilterCreatedWeek "filter.created_week" {
        en: t("Created in the last 7 days"),
        fr: t("Créés ces 7 derniers jours"),
    }
    FilterToCheck "filter.to_check" {
        en: t("To check"),
        fr: t("À vérifier"),
    }
    FilterInactive "filter.inactive" {
        en: t("Superseded and retired"),
        fr: t("Remplacés et obsolètes"),
    }
    FilterClear "filter.clear" {
        en: t("Clear filter"),
        fr: t("Effacer le filtre"),
    }
    TableGroupProgress "table.group_progress" {
        en: t("{done} of {total} done"),
        fr: p_by("done", "{done} sur {total} terminé", "{done} sur {total} terminés"),
    }
    InboxCount "inbox.count" {
        en: p("{n} note", "{n} notes"),
        fr: p("{n} note", "{n} notes"),
    }
    InboxPlaceholder "inbox.placeholder" {
        en: t("Note for {project}"),
        fr: t("Note pour {project}"),
    }
    InboxAdd "inbox.add" {
        en: t("Add"),
        fr: t("Ajouter"),
    }
    InboxFilterOpen "inbox.filter.open" {
        en: t("Open"),
        fr: t("À traiter"),
    }
    InboxFilterFiled "inbox.filter.filed" {
        en: t("Filed"),
        fr: t("Classées"),
    }
    InboxFile "inbox.file" {
        en: t("File with Claude Code"),
        fr: t("Classer avec Claude Code"),
    }
    InboxFiledAs "inbox.filed_as" {
        en: t("Filed as"),
        fr: t("Classée dans"),
    }
    InboxDismissed "inbox.dismissed" {
        en: t("Dismissed"),
        fr: t("Écartée"),
    }
    InboxByClaude "inbox.by_claude" {
        en: t("by Claude Code"),
        fr: t("par Claude Code"),
    }
    InboxMakeTopic "inbox.make_topic" {
        en: t("Make topic"),
        fr: t("Créer un sujet"),
    }
    InboxFileTo "inbox.file_to" {
        en: t("File\u{2026}"),
        fr: t("Classer\u{2026}"),
    }
    InboxPickNewEpic "inbox.pick.new_epic" {
        en: t("New epic"),
        fr: t("Nouvel epic"),
    }
    InboxPickInEpic "inbox.pick.in_epic" {
        en: t("New topic in {path}"),
        fr: t("Nouveau sujet dans {path}"),
    }
    InboxPickAsEntry "inbox.pick.as_entry" {
        en: t("Entry in {path}"),
        fr: t("Entrée dans {path}"),
    }
    FileAsQuestion "file.as_question" {
        en: t("Question for {path}"),
        fr: t("Question pour {path}"),
    }
    FileAsAnswer "file.as_answer" {
        en: t("Answer to {id}"),
        fr: t("Réponse à {id}"),
    }
    InboxAnswers "inbox.answers" {
        en: t("answers {id}"),
        fr: t("répond à {id}"),
    }
    InboxAnswered "inbox.answered" {
        en: t("Answered {id}"),
        fr: t("A répondu à {id}"),
    }
    InboxAsked "inbox.asked" {
        en: t("Asked {id}"),
        fr: t("Question {id} posée"),
    }
    InboxEmpty "inbox.empty" {
        en: t("Inbox is empty. Captured notes wait here until they are filed."),
        fr: t("La boîte de réception est vide. Les notes saisies attendent ici d\u{2019}être classées."),
    }
    InboxFiledEmpty "inbox.filed_empty" {
        en: t("No filed notes yet."),
        fr: t("Aucune note classée pour l\u{2019}instant."),
    }
    AttachButton "attach.button" {
        en: t("Attach files\u{2026}"),
        fr: t("Joindre des fichiers\u{2026}"),
    }
    AttachDrop "attach.drop" {
        en: t("Drop to attach"),
        fr: t("Déposer pour joindre"),
    }
    AttachAdding "attach.adding" {
        en: t("Adding\u{2026} {percent}"),
        fr: t("Ajout\u{2026} {percent}"),
    }
    AttachPastedName "attach.pasted_name" {
        en: t("Pasted image {date} {time}.png"),
        fr: t("Image collée {date} {time}.png"),
    }
    AttachTooLarge "attach.too_large" {
        en: t("{name} is {size}; the limit is 25 MB per file."),
        fr: t("{name} pèse {size}\u{202f}; la limite est de 25\u{202f}Mo par fichier."),
    }
    AttachTooMany "attach.too_many" {
        en: t("20 files is the most a note, an entry or a description can hold."),
        fr: t("Une note, une entrée ou une description contient 20 fichiers au plus."),
    }
    AttachReadFailed "attach.read_failed" {
        en: t("Could not read {name}. It may have moved or be in use."),
        fr: t("Impossible de lire {name}. Il a peut-être été déplacé, ou il est utilisé."),
    }
    AttachLargeNotice "attach.large_notice" {
        en: t("Files over 10 MB are also kept in every snapshot."),
        fr: t("Les fichiers de plus de 10\u{202f}Mo sont aussi conservés dans chaque instantané."),
    }
    AttachCount "attach.count" {
        en: p("{n} file", "{n} files"),
        fr: p("{n} fichier", "{n} fichiers"),
    }
    AttachView "attach.view" {
        en: t("View"),
        fr: t("Afficher"),
    }
    AttachSaveAs "attach.save_as" {
        en: t("Save as\u{2026}"),
        fr: t("Enregistrer sous\u{2026}"),
    }
    AttachSaved "attach.saved" {
        en: t("Saved to {folder}."),
        fr: t("Enregistré dans {folder}."),
    }
    AttachShowInFolder "attach.show_in_folder" {
        en: t("Show in folder"),
        fr: t("Afficher dans le dossier"),
    }
    AttachSaveFailed "attach.save_failed" {
        en: t("Could not save {name}. {reason}"),
        fr: t("Impossible d\u{2019}enregistrer {name}. {reason}"),
    }
    AttachRemove "attach.remove" {
        en: t("Remove"),
        fr: t("Retirer"),
    }
    AttachRemoved "attach.removed" {
        en: t("File removed."),
        fr: t("Fichier retiré."),
    }
    AttachRestored "attach.restored" {
        en: t("File restored."),
        fr: t("Fichier restauré."),
    }
    AttachMovedTo "attach.moved_to" {
        en: t("Moved to {id}"),
        fr: t("Déplacés vers {id}"),
    }
    AttachPosition "attach.position" {
        en: t("{i} of {n}"),
        fr: t("{i} sur {n}"),
    }
    AttachPrev "attach.prev" {
        en: t("Previous file"),
        fr: t("Fichier précédent"),
    }
    AttachNext "attach.next" {
        en: t("Next file"),
        fr: t("Fichier suivant"),
    }
    AttachFit "attach.fit" {
        en: t("Fit"),
        fr: t("Ajuster"),
    }
    AttachActual "attach.actual" {
        en: t("Actual size"),
        fr: t("Taille réelle"),
    }
    AttachTruncated "attach.truncated" {
        en: t("First 1 MB shown. Save the file to see all of it."),
        fr: t("Premier Mo affiché. Enregistrez le fichier pour le voir en entier."),
    }
    AttachGone "attach.gone" {
        en: t("The file was removed while the editor was open; add it again."),
        fr: t("Le fichier a été retiré pendant que l\u{2019}éditeur était ouvert\u{202f}; ajoutez-le de nouveau."),
    }
    AttachOpen "attach.open" {
        en: t("Open in another app"),
        fr: t("Ouvrir dans une autre application"),
    }
    AttachOpenTitle "attach.open_title" {
        en: t("Open in another app?"),
        fr: t("Ouvrir dans une autre application\u{202f}?"),
    }
    AttachOpenNotice "attach.open_notice" {
        en: t("Acta keeps a decrypted copy while the other app has it open, saves your changes back and then deletes it."),
        fr: t("Acta garde une copie déchiffrée tant que l\u{2019}autre application l\u{2019}utilise, enregistre vos modifications dans Acta, puis la supprime."),
    }
    AttachOpenProgram "attach.open_program" {
        en: t("{name} would run as a program, so Acta does not open it. Use Save as instead."),
        fr: t("{name} s\u{2019}exécuterait comme un programme\u{a0}: Acta ne l\u{2019}ouvre pas. Utilisez Enregistrer sous."),
    }
    AttachOpenFailed "attach.open_failed" {
        en: t("Could not open {name}. {reason}"),
        fr: t("Impossible d\u{2019}ouvrir {name}. {reason}"),
    }
    AttachSavedBack "attach.saved_back" {
        en: t("Saved back to “{note}”."),
        fr: t("Modifications enregistrées dans «\u{202f}{note}\u{202f}»."),
    }
    AttachSyncFailed "attach.sync_failed" {
        en: t("Could not save {name} back to Acta. {reason}"),
        fr: t("Impossible d\u{2019}enregistrer {name} dans Acta. {reason}"),
    }
    AttachEditPrompt "attach.edit_prompt" {
        en: t("{file} saved to the note. Done?"),
        fr: t("{file} enregistré dans la note. Terminé\u{202f}?"),
    }
    AttachEditDone "attach.edit_done" {
        en: t("Done"),
        fr: t("Terminé"),
    }
    AttachEditKeep "attach.edit_keep" {
        en: t("Keep editing"),
        fr: t("Continuer à modifier"),
    }
    AttachEditing "attach.editing" {
        en: p("{n} file being edited", "{n} files being edited"),
        fr: p("{n} fichier en cours de modification", "{n} fichiers en cours de modification"),
    }
    AttachEditingDone "attach.editing_done" {
        en: t("Done with {file}"),
        fr: t("Terminer {file}"),
    }
    AttachEditBusy "attach.edit_busy" {
        en: t("{file} is still open in another app. Close it there, then choose Done."),
        fr: t("{file} est encore ouvert dans une autre application. Fermez-le, puis choisissez Terminé."),
    }
    AttachEditingShow "attach.editing_show" {
        en: t("Show {file} (not saved back)"),
        fr: t("Afficher {file} (non enregistré)"),
    }
    AttachEditingDiscard "attach.editing_discard" {
        en: t("Delete the copy of {file}"),
        fr: t("Supprimer la copie de {file}"),
    }
    AttachRecoverKept "attach.recover_kept" {
        en: p("A file edited in another app was not saved back to Acta. It is listed in the status bar.", "{n} files edited in another app were not saved back to Acta. They are listed in the status bar."),
        fr: p("Un fichier modifié dans une autre application n\u{2019}a pas été enregistré dans Acta. Il figure dans la barre d\u{2019}état.", "{n} fichiers modifiés dans une autre application n\u{2019}ont pas été enregistrés dans Acta. Ils figurent dans la barre d\u{2019}état."),
    }
    VoiceButton "voice.button" {
        en: t("Dictate"),
        fr: t("Dicter"),
    }
    VoiceButtonSetup "voice.button_setup" {
        en: t("Dictate\u{2026}"),
        fr: t("Dicter\u{2026}"),
    }
    VoiceButtonDownloading "voice.button_downloading" {
        en: t("Dictation is downloading its model: {percent}"),
        fr: t("La dictée télécharge son modèle\u{a0}: {percent}"),
    }
    VoiceStop "voice.stop" {
        en: t("Stop dictating"),
        fr: t("Arrêter la dictée"),
    }
    VoiceStarting "voice.starting" {
        en: t("Starting\u{2026}"),
        fr: t("Démarrage\u{2026}"),
    }
    VoiceListening "voice.listening" {
        en: t("Listening"),
        fr: t("À l\u{2019}écoute"),
    }
    VoiceWriting "voice.writing" {
        en: t("Writing text\u{2026}"),
        fr: t("Écriture du texte\u{2026}"),
    }
    VoiceStoppedSilence "voice.stopped_silence" {
        en: t("Dictation stopped after a minute of silence."),
        fr: t("Dictée arrêtée après une minute de silence."),
    }
    VoiceStoppedLimit "voice.stopped_limit" {
        en: t("Dictation stops after 10 minutes. Start again to go on."),
        fr: t("La dictée s\u{2019}arrête après 10 minutes. Recommencez pour continuer."),
    }
    VoiceNothingHeard "voice.nothing_heard" {
        en: t("Nothing was heard. Check the microphone in Settings > Voice."),
        fr: t("Rien n\u{2019}a été entendu. Vérifiez le micro dans Paramètres > Voix."),
    }
    VoiceSettingsLink "voice.settings_link" {
        en: t("Voice settings"),
        fr: t("Paramètres de la voix"),
    }
    VoiceSlow "voice.slow" {
        en: t("Dictation is slow on this computer. A smaller model is faster."),
        fr: t("La dictée est lente sur cet ordinateur. Un modèle plus petit est plus rapide."),
    }
    VoiceErrorBlocked "voice.error.blocked" {
        en: t("Acta is not allowed to use the microphone."),
        fr: t("Acta n\u{2019}est pas autorisé à utiliser le micro."),
    }
    VoiceErrorOpenPrivacy "voice.error.open_privacy" {
        en: t("Open privacy settings"),
        fr: t("Ouvrir les paramètres de confidentialité"),
    }
    VoiceErrorOpenSystemSettings "voice.error.open_system_settings" {
        en: t("Open System Settings"),
        fr: t("Ouvrir Réglages Système"),
    }
    VoiceErrorNoDevice "voice.error.no_device" {
        en: t("No microphone was found."),
        fr: t("Aucun micro n\u{2019}a été trouvé."),
    }
    VoiceErrorDeviceLost "voice.error.device_lost" {
        en: t("The microphone stopped. What was heard is kept."),
        fr: t("Le micro s\u{2019}est arrêté. Ce qui a été entendu est conservé."),
    }
    VoiceErrorModel "voice.error.model" {
        en: t("The dictation model is missing or damaged."),
        fr: t("Le modèle de dictée est absent ou endommagé."),
    }
    VoiceErrorDownloadAgain "voice.error.download_again" {
        en: t("Download again"),
        fr: t("Télécharger à nouveau"),
    }
    VoiceErrorEngine "voice.error.engine" {
        en: t("Dictation stopped unexpectedly. Your text is safe."),
        fr: t("La dictée s\u{2019}est arrêtée de façon inattendue. Votre texte est intact."),
    }
    VoiceErrorSpeechBlocked "voice.error.speech_blocked" {
        en: t("Acta is not allowed to use the macOS recogniser."),
        fr: t("Acta n\u{2019}est pas autorisé à utiliser la reconnaissance de macOS."),
    }
    VoiceSetupTitle "voice.setup.title" {
        en: t("Dictate with your voice"),
        fr: t("Dicter avec votre voix"),
    }
    VoiceSetupBody "voice.setup.body" {
        en: t("Acta turns what you say into text on this computer. Your voice never leaves it and is never saved."),
        fr: t("Acta transforme ce que vous dites en texte sur cet ordinateur. Votre voix n\u{2019}en sort jamais et n\u{2019}est jamais enregistrée."),
    }
    VoiceSetupCpu "voice.setup.cpu" {
        en: t("{size} download · works on this computer\u{2019}s processor"),
        fr: t("Téléchargement de {size} · fonctionne avec le processeur de cet ordinateur"),
    }
    VoiceSetupGpu "voice.setup.gpu" {
        en: t("{size} download · uses this computer\u{2019}s graphics"),
        fr: t("Téléchargement de {size} · utilise la carte graphique de cet ordinateur"),
    }
    VoiceSetupFree "voice.setup.free" {
        en: t("Free on this disk: {free}."),
        fr: t("Libre sur ce disque\u{a0}: {free}."),
    }
    VoiceSetupNoSpace "voice.setup.no_space" {
        en: t("Not enough free space: {size} needed, {free} free."),
        fr: t("Pas assez d\u{2019}espace libre\u{a0}: {size} nécessaires, {free} libres."),
    }
    VoiceSetupSystem "voice.setup.system" {
        en: t("Use the macOS recogniser instead: nothing to download"),
        fr: t("Utiliser plutôt la reconnaissance de macOS\u{a0}: rien à télécharger"),
    }
    VoiceSetupSystemPrimary "voice.setup.system_primary" {
        en: t("Use the macOS recogniser"),
        fr: t("Utiliser la reconnaissance de macOS"),
    }
    VoiceSetupUnavailable "voice.setup.unavailable" {
        en: t("Dictation needs at least 2 GB of memory; this computer has {memory}."),
        fr: t("La dictée demande au moins 2 Go de mémoire\u{202f}; cet ordinateur en a {memory}."),
    }
    VoiceSetupUnsupportedCpu "voice.setup.unsupported_cpu" {
        en: t("Dictation needs a processor from 2013 or later; this one is older."),
        fr: t("La dictée demande un processeur de 2013 ou plus récent\u{202f}; celui-ci est plus ancien."),
    }
    VoiceSetupMore "voice.setup.more" {
        en: t("Other models are in Settings > Voice."),
        fr: t("Les autres modèles sont dans Paramètres > Voix."),
    }
    VoiceSetupDownload "voice.setup.download" {
        en: t("Download {size}"),
        fr: t("Télécharger {size}"),
    }
    VoiceDownloadProgressTitle "voice.download.progress_title" {
        en: t("Downloading Whisper {model}\u{2026}"),
        fr: t("Téléchargement de Whisper {model}\u{2026}"),
    }
    VoiceDownloadBytes "voice.download.bytes" {
        en: t("{done} of {size}"),
        fr: t("{done} sur {size}"),
    }
    VoiceDownloadChecking "voice.download.checking" {
        en: t("Checking\u{2026}"),
        fr: t("Vérification\u{2026}"),
    }
    VoiceDownloadReady "voice.download.ready" {
        en: t("Ready. Press {shortcut} in a text, or the microphone, to dictate."),
        fr: t("Prêt. Appuyez sur {shortcut} dans un texte, ou sur le micro, pour dicter."),
    }
    VoiceDownloadHide "voice.download.hide" {
        en: t("Hide"),
        fr: t("Masquer"),
    }
    VoiceDownloadCancel "voice.download.cancel" {
        en: t("Cancel download"),
        fr: t("Annuler le téléchargement"),
    }
    VoiceDownloadFailed "voice.download.failed" {
        en: t("The download stopped. {reason}"),
        fr: t("Le téléchargement s\u{2019}est arrêté. {reason}"),
    }
    VoiceDownloadMismatch "voice.download.mismatch" {
        en: t("The file did not match. Try again later."),
        fr: t("Le fichier ne correspond pas. Réessayez plus tard."),
    }
    VoiceDownloadOffline "voice.download.offline" {
        en: t("There is no connection."),
        fr: t("Il n\u{2019}y a pas de connexion."),
    }
    VoiceSettingsTitle "voice.settings.title" {
        en: t("Voice"),
        fr: t("Voix"),
    }
    VoiceSettingsEngine "voice.settings.engine" {
        en: t("Dictation"),
        fr: t("Dictée"),
    }
    VoiceSettingsEngineHint "voice.settings.engine_hint" {
        en: t("Dictation in notes, descriptions and documents. Your voice never leaves this computer."),
        fr: t("Dictée dans les notes, les descriptions et les documents. Votre voix ne quitte jamais cet ordinateur."),
    }
    VoiceEngineWhisper "voice.engine.whisper" {
        en: t("Whisper, on this computer"),
        fr: t("Whisper, sur cet ordinateur"),
    }
    VoiceEngineMacos "voice.engine.macos" {
        en: t("macOS recogniser, on this computer"),
        fr: t("Reconnaissance de macOS, sur cet ordinateur"),
    }
    VoiceEngineOff "voice.engine.off" {
        en: t("Off"),
        fr: t("Désactivée"),
    }
    VoiceSettingsModel "voice.settings.model" {
        en: t("Model"),
        fr: t("Modèle"),
    }
    VoiceSettingsModelHint "voice.settings.model_hint" {
        en: t("Recommended for this computer: {model}. Larger models are more accurate and slower."),
        fr: t("Recommandé pour cet ordinateur\u{a0}: {model}. Les modèles plus grands sont plus précis et plus lents."),
    }
    VoiceSettingsModelHintGpu "voice.settings.model_hint_gpu" {
        en: t("This computer\u{2019}s graphics can run the large model quickly."),
        fr: t("La carte graphique de cet ordinateur fait tourner le grand modèle rapidement."),
    }
    VoiceSettingsGpu "voice.settings.gpu" {
        en: t("Use the graphics card"),
        fr: t("Utiliser la carte graphique"),
    }
    VoiceSettingsGpuHint "voice.settings.gpu_hint" {
        en: t("Faster with large models. Acta uses the processor when the graphics card cannot be used."),
        fr: t("Plus rapide avec les grands modèles. Acta utilise le processeur quand la carte graphique n\u{2019}est pas utilisable."),
    }
    VoiceSettingsLanguage "voice.settings.language" {
        en: t("Language"),
        fr: t("Langue"),
    }
    VoiceSettingsLanguageHint "voice.settings.language_hint" {
        en: t("Pick one if dictation mistakes one language for the other."),
        fr: t("Choisissez-en une si la dictée confond les deux langues."),
    }
    VoiceLanguageAuto "voice.language.auto" {
        en: t("English or French, detected"),
        fr: t("Anglais ou français, détecté"),
    }
    VoiceLanguageEn "voice.language.en" {
        en: t("English"),
        fr: t("Anglais"),
    }
    VoiceLanguageFr "voice.language.fr" {
        en: t("French"),
        fr: t("Français"),
    }
    VoiceSettingsMicrophone "voice.settings.microphone" {
        en: t("Microphone"),
        fr: t("Micro"),
    }
    VoiceSettingsMicrophoneDefault "voice.settings.microphone_default" {
        en: t("System default"),
        fr: t("Celui du système"),
    }
    VoiceSettingsShortcut "voice.settings.shortcut" {
        en: t("Shortcut"),
        fr: t("Raccourci"),
    }
    VoiceSettingsShortcutHint "voice.settings.shortcut_hint" {
        en: t("Press once to start and again to stop, or hold it while you speak."),
        fr: t("Appuyez une fois pour commencer et une autre pour arrêter, ou maintenez-le pendant que vous parlez."),
    }
    VoiceModelTinyHint "voice.model.tiny_hint" {
        en: t("{size} · for older computers; rough in French"),
        fr: t("{size} · pour les ordinateurs anciens\u{202f}; approximatif en français"),
    }
    VoiceModelBaseHint "voice.model.base_hint" {
        en: t("{size} · fast; fair accuracy"),
        fr: t("{size} · rapide\u{202f}; précision correcte"),
    }
    VoiceModelSmallHint "voice.model.small_hint" {
        en: t("{size} · good for English and French"),
        fr: t("{size} · bon en anglais et en français"),
    }
    VoiceModelTurboHint "voice.model.turbo_hint" {
        en: t("{size} · most accurate; best with a graphics card"),
        fr: t("{size} · le plus précis\u{202f}; idéal avec une carte graphique"),
    }
    VoiceModelRecommended "voice.model.recommended" {
        en: t("Recommended"),
        fr: t("Recommandé"),
    }
    VoiceModelDownload "voice.model.download" {
        en: t("Download"),
        fr: t("Télécharger"),
    }
    VoiceModelInUse "voice.model.in_use" {
        en: t("In use"),
        fr: t("Utilisé"),
    }
    VoiceModelUse "voice.model.use" {
        en: t("Use"),
        fr: t("Utiliser"),
    }
    VoiceModelDelete "voice.model.delete" {
        en: t("Delete model"),
        fr: t("Supprimer le modèle"),
    }
    VoiceModelDeleteTitle "voice.model.delete_title" {
        en: t("Delete Whisper {model}?"),
        fr: t("Supprimer Whisper {model}\u{202f}?"),
    }
    VoiceModelDeleteBody "voice.model.delete_body" {
        en: t("It will be downloaded again ({size}) if you choose it later."),
        fr: t("Il sera téléchargé à nouveau ({size}) si vous le choisissez plus tard."),
    }
    VoiceModelBusy "voice.model.busy" {
        en: t("Stop dictating before deleting the model in use."),
        fr: t("Arrêtez la dictée avant de supprimer le modèle utilisé."),
    }
    VoiceModelsWhere "voice.models.where" {
        en: t("Models are kept in {path}. Free on this disk: {free}."),
        fr: t("Les modèles sont conservés dans {path}. Libre sur ce disque\u{a0}: {free}."),
    }
    VoiceModelsUsed "voice.models.used" {
        en: t("Downloaded models: {size}."),
        fr: t("Modèles téléchargés\u{a0}: {size}."),
    }
    KbWrittenDocument "kb.written.document" {
        en: t("Written by {author} {when}"),
        fr: t("Écrit par {author} {when}"),
    }
    KbWrittenMemory "kb.written.memory" {
        en: t("Written by {author} {when}"),
        fr: t("Écrite par {author} {when}"),
    }
    KbEditedDocument "kb.edited.document" {
        en: t("edited by {author} {when}"),
        fr: t("modifié par {author} {when}"),
    }
    KbEditedMemory "kb.edited.memory" {
        en: t("edited by {author} {when}"),
        fr: t("modifiée par {author} {when}"),
    }
    KbFromEpic "kb.from_epic" {
        en: t("From epic {name}"),
        fr: t("De l\u{2019}epic {name}"),
    }
    KbFromProject "kb.from_project" {
        en: t("From project {name}"),
        fr: t("Du projet {name}"),
    }
    KbMoreInherited "kb.more_inherited" {
        en: t("{n} more from epic and project"),
        fr: p("{n} autre hérité de l\u{2019}epic et du projet", "{n} autres hérités de l\u{2019}epic et du projet"),
    }
    KbMoreInheritedProject "kb.more_inherited.project" {
        en: t("{n} more from project {name}"),
        fr: p("{n} autre hérité du projet {name}", "{n} autres hérités du projet {name}"),
    }
    KbMoreEpic "kb.more_epic" {
        en: t("{n} more in the topics of this epic"),
        fr: t("{n} de plus dans les sujets de cet epic"),
    }
    KbMoreProject "kb.more_project" {
        en: t("{n} more in this project\u{2019}s epics and topics"),
        fr: t("{n} de plus dans les epics et sujets de ce projet"),
    }
    KbEmpty "kb.empty" {
        en: t("No documents or memories yet."),
        fr: t("Aucun document ni mémoire pour l\u{2019}instant."),
    }
    KbSummaryMemory "kb.summary.memory" {
        en: t("One line: the fact, in short"),
        fr: t("Une ligne\u{a0}: le fait, en bref"),
    }
    KbSummaryDocument "kb.summary.document" {
        en: t("One line: what this is and when to read it"),
        fr: t("Une ligne\u{a0}: ce que c\u{2019}est et quand le lire"),
    }
    KbShowHistory "kb.show_history" {
        en: t("Show history"),
        fr: t("Afficher l\u{2019}historique"),
    }
    KbMoveEpic "kb.move_epic" {
        en: t("Move to epic \"{name}\""),
        fr: t("Déplacer vers l\u{2019}epic «\u{202f}{name}\u{202f}»"),
    }
    KbMoveProject "kb.move_project" {
        en: t("Move to project \"{name}\""),
        fr: t("Déplacer vers le projet «\u{202f}{name}\u{202f}»"),
    }
    KbMoveTo "kb.move_to" {
        en: t("Move to\u{2026}"),
        fr: t("Déplacer vers\u{2026}"),
    }
    KbChangeKind "kb.change_kind" {
        en: t("Change kind"),
        fr: t("Changer de nature"),
    }
    KbSaveFile "kb.save_file" {
        en: t("Save as file"),
        fr: t("Enregistrer comme fichier"),
    }
    KbSavedFile "kb.saved_file" {
        en: t("Saved {name}. The file is not encrypted."),
        fr: t("{name} enregistré. Le fichier n\u{2019}est pas chiffré."),
    }
    KbMovedProjectDocument "kb.moved.project.document" {
        en: t("Moved to project {name}."),
        fr: t("Déplacé vers le projet {name}."),
    }
    KbMovedProjectMemory "kb.moved.project.memory" {
        en: t("Moved to project {name}."),
        fr: t("Déplacée vers le projet {name}."),
    }
    KbMovedEpicDocument "kb.moved.epic.document" {
        en: t("Moved to epic {name}."),
        fr: t("Déplacé vers l\u{2019}epic {name}."),
    }
    KbMovedEpicMemory "kb.moved.epic.memory" {
        en: t("Moved to epic {name}."),
        fr: t("Déplacée vers l\u{2019}epic {name}."),
    }
    KbMovedTopicDocument "kb.moved.topic.document" {
        en: t("Moved to topic {name}."),
        fr: t("Déplacé vers le sujet {name}."),
    }
    KbMovedTopicMemory "kb.moved.topic.memory" {
        en: t("Moved to topic {name}."),
        fr: t("Déplacée vers le sujet {name}."),
    }
    KbScope "kb.scope" {
        en: t("{project} · {documents}, {memories}"),
        fr: t("{project} · {documents}, {memories}"),
    }
    KbSearch "kb.search" {
        en: t("Search knowledge"),
        fr: t("Rechercher dans les connaissances"),
    }
    KbFilterLevel "kb.filter.level" {
        en: t("Level: {value}"),
        fr: t("Niveau\u{a0}: {value}"),
    }
    KbFilterKind "kb.filter.kind" {
        en: t("Kind: {value}"),
        fr: t("Nature\u{a0}: {value}"),
    }
    KbFilterAuthor "kb.filter.author" {
        en: t("Author: {value}"),
        fr: t("Auteur\u{a0}: {value}"),
    }
    KbValueAll "kb.value.all" {
        en: t("All"),
        fr: t("Tous"),
    }
    KbValueAllKind "kb.value.all.kind" {
        en: t("All"),
        fr: t("Toutes"),
    }
    KbValueProject "kb.value.project" {
        en: t("Project"),
        fr: t("Projet"),
    }
    KbValueEpics "kb.value.epics" {
        en: t("Epics"),
        fr: t("Epics"),
    }
    KbValueTopics "kb.value.topics" {
        en: t("Topics"),
        fr: t("Sujets"),
    }
    KbValueDocuments "kb.value.documents" {
        en: t("Documents"),
        fr: t("Documents"),
    }
    KbValueMemories "kb.value.memories" {
        en: t("Memories"),
        fr: t("Mémoires"),
    }
    KbResults "kb.results" {
        en: p("{n} result for \"{query}\"", "{n} results for \"{query}\""),
        fr: p("{n} résultat pour «\u{202f}{query}\u{202f}»", "{n} résultats pour «\u{202f}{query}\u{202f}»"),
    }
    KbNoResults "kb.no_results" {
        en: t("Nothing in this project mentions \"{query}\"."),
        fr: t("Rien dans ce projet ne mentionne «\u{202f}{query}\u{202f}»."),
    }
    KbInactiveRow "kb.inactive_row" {
        en: t("{n} superseded or retired"),
        fr: p("{n} élément remplacé ou obsolète", "{n} éléments remplacés ou obsolètes"),
    }
    KbToCheckEmpty "kb.to_check_empty" {
        en: t("Nothing to check."),
        fr: t("Rien à vérifier."),
    }
    KbInactiveEmpty "kb.inactive_empty" {
        en: t("Nothing is superseded or retired."),
        fr: t("Aucun élément remplacé ou obsolète."),
    }
    KbReasonConflict "kb.reason.conflict" {
        en: t("May contradict {id}"),
        fr: t("Contredit peut-être {id}"),
    }
    KbReasonDuplicate "kb.reason.duplicate" {
        en: t("Possible duplicate of {id}"),
        fr: t("Doublon possible de {id}"),
    }
    KbReasonFileGone "kb.reason.file_gone" {
        en: t("{file} was deleted or moved"),
        fr: t("{file} a été supprimé ou déplacé"),
    }
    KbReasonFileGoneMore "kb.reason.file_gone_more" {
        en: p("{file} and {n} more file were deleted or moved", "{file} and {n} more files were deleted or moved"),
        fr: p("{file} et {n} autre fichier ont été supprimés ou déplacés", "{file} et {n} autres fichiers ont été supprimés ou déplacés"),
    }
    KbReasonFileChanged "kb.reason.file_changed" {
        en: t("{file} changed since it was checked"),
        fr: t("{file} a changé depuis la dernière vérification"),
    }
    KbReasonFileChangedMore "kb.reason.file_changed_more" {
        en: p("{file} and {n} more file changed since they were checked", "{file} and {n} more files changed since they were checked"),
        fr: p("{file} et {n} autre fichier ont changé depuis la dernière vérification", "{file} et {n} autres fichiers ont changé depuis la dernière vérification"),
    }
    KbReasonBranchGone "kb.reason.branch_gone" {
        en: t("Branch {branch} no longer exists"),
        fr: t("La branche {branch} n\u{2019}existe plus"),
    }
    KbReasonBranchMerged "kb.reason.branch_merged" {
        en: t("Branch {branch} was merged"),
        fr: t("La branche {branch} a été fusionnée"),
    }
    KbReasonFolderRemoved "kb.reason.folder_removed" {
        en: t("Its folder was removed from Acta"),
        fr: t("Son dossier a été retiré d\u{2019}Acta"),
    }
    KbReasonTopicDone "kb.reason.topic_done" {
        en: t("Its topic is done"),
        fr: t("Son sujet est terminé"),
    }
    KbReasonTopicDropped "kb.reason.topic_dropped" {
        en: t("Its topic was dropped"),
        fr: t("Son sujet a été abandonné"),
    }
    KbReasonOld "kb.reason.old" {
        en: t("Not checked for {days} days"),
        fr: t("Non vérifiée depuis {days} jours"),
    }
    KbVerify "kb.verify" {
        en: t("Mark as still true"),
        fr: t("Marquer comme toujours valable"),
    }
    KbRetire "kb.retire" {
        en: t("Mark as no longer true"),
        fr: t("Marquer comme obsolète"),
    }
    KbRetiredToastDocument "kb.retired_toast.document" {
        en: t("Marked as no longer true."),
        fr: t("Marqué comme obsolète."),
    }
    KbRetiredToastMemory "kb.retired_toast.memory" {
        en: t("Marked as no longer true."),
        fr: t("Marquée comme obsolète."),
    }
    KbMakeLive "kb.make_live" {
        en: t("Make live again"),
        fr: t("Rétablir"),
    }
    KbNoticeSupersededDocument "kb.notice.superseded.document" {
        en: t("Superseded by {title} on {date}."),
        fr: t("Remplacé le {date} par {title}."),
    }
    KbNoticeSupersededMemory "kb.notice.superseded.memory" {
        en: t("Superseded by {title} on {date}."),
        fr: t("Remplacée le {date} par {title}."),
    }
    KbNoticeRetiredDocument "kb.notice.retired.document" {
        en: t("Retired by {author} on {date}."),
        fr: t("Rendu obsolète le {date} par {author}."),
    }
    KbNoticeRetiredMemory "kb.notice.retired.memory" {
        en: t("Retired by {author} on {date}."),
        fr: t("Rendue obsolète le {date} par {author}."),
    }
    KbNoticeConflict "kb.notice.conflict" {
        en: t("May contradict {id}."),
        fr: t("Contredit peut-être {id}."),
    }
    KbNoticeDuplicate "kb.notice.duplicate" {
        en: t("Possible duplicate of {id}."),
        fr: t("Doublon possible de {id}."),
    }
    KbThisReplaces "kb.this_replaces" {
        en: t("This replaces it"),
        fr: t("Celle-ci la remplace"),
    }
    KbReplacedToast "kb.replaced_toast" {
        en: t("{id} is now superseded by this."),
        fr: t("{id} est désormais remplacée par celle-ci."),
    }
    KbMergeIntoId "kb.merge_into_id" {
        en: t("Merge into {id}"),
        fr: t("Fusionner dans {id}"),
    }
    KbMergeHere "kb.merge_here" {
        en: t("Merge {id} into this"),
        fr: t("Fusionner {id} dans celle-ci"),
    }
    KbMergeInto "kb.merge_into" {
        en: t("Merge into\u{2026}"),
        fr: t("Fusionner dans\u{2026}"),
    }
    KbMerged "kb.merged" {
        en: t("Merged into {id}."),
        fr: t("Fusionnée dans {id}."),
    }
    KbPropBranch "kb.prop.branch" {
        en: t("Branch"),
        fr: t("Branche"),
    }
    KbPropSources "kb.prop.sources" {
        en: t("Sources"),
        fr: t("Sources"),
    }
    KbBranchMerged "kb.branch.merged" {
        en: t("merged"),
        fr: t("fusionnée"),
    }
    KbBranchGone "kb.branch.gone" {
        en: t("no longer exists"),
        fr: t("n\u{2019}existe plus"),
    }
    KbBranchTip "kb.branch.tip" {
        en: t("True only on this branch, in {folder}."),
        fr: t("Valable seulement sur cette branche, dans {folder}."),
    }
    KbSourceEntry "kb.source.entry" {
        en: t("{topic}, entry of {date}"),
        fr: t("{topic}, entrée du {date}"),
    }
    KbSourceMissing "kb.source.missing" {
        en: t("A record not in this database"),
        fr: t("Un élément absent de cette base"),
    }
    KbSourceCommit "kb.source.commit" {
        en: t("Commit {sha}"),
        fr: t("Commit {sha}"),
    }
    KbSourceCopyCommit "kb.source.copy_commit" {
        en: t("Copy commit id"),
        fr: t("Copier l\u{2019}identifiant du commit"),
    }
    KbSourceCopyPath "kb.source.copy_path" {
        en: t("{folder} · Copy path"),
        fr: t("{folder} · Copier le chemin"),
    }
    KbSourceChanged "kb.source.changed" {
        en: t("changed since checked"),
        fr: t("modifié depuis la vérification"),
    }
    KbSourceGone "kb.source.gone" {
        en: t("deleted or moved"),
        fr: t("supprimé ou déplacé"),
    }
    KbProvFrom "kb.prov.from" {
        en: t("From topic {id}"),
        fr: t("Depuis le sujet {id}"),
    }
    KbProvBranch "kb.prov.branch" {
        en: t("On branch {branch}"),
        fr: t("Sur la branche {branch}"),
    }
    KbProvCheckedDocument "kb.prov.checked.document" {
        en: t("Checked {when} by {author}"),
        fr: t("Vérifié {when} par {author}"),
    }
    KbProvCheckedMemory "kb.prov.checked.memory" {
        en: t("Checked {when} by {author}"),
        fr: t("Vérifiée {when} par {author}"),
    }
    KbSessionOn "kb.session.on" {
        en: t("A Claude Code session on {topic}"),
        fr: t("Une session Claude Code sur {topic}"),
    }
    KbSessionAny "kb.session.any" {
        en: t("A Claude Code session"),
        fr: t("Une session Claude Code"),
    }
    KbSessionBranch "kb.session.branch" {
        en: t("Branch {branch}"),
        fr: t("Branche {branch}"),
    }
    KbAlsoOpenMemory "kb.also_open.memory" {
        en: t("Claude Code is working with this memory on {topic}"),
        fr: t("Claude Code travaille avec cette mémoire sur {topic}"),
    }
    KbAlsoOpenDocument "kb.also_open.document" {
        en: t("Claude Code is working with this document on {topic}"),
        fr: t("Claude Code travaille avec ce document sur {topic}"),
    }
    KbAlsoOpenMemoryAny "kb.also_open.memory_any" {
        en: t("Claude Code is working with this memory"),
        fr: t("Claude Code travaille avec cette mémoire"),
    }
    KbAlsoOpenDocumentAny "kb.also_open.document_any" {
        en: t("Claude Code is working with this document"),
        fr: t("Claude Code travaille avec ce document"),
    }
    KbAlsoOpenRead "kb.also_open.read" {
        en: t("Last read {when}"),
        fr: t("Dernière lecture {when}"),
    }
    KbAlsoOpenWrote "kb.also_open.wrote" {
        en: t("Last changed {when}"),
        fr: t("Dernière modification {when}"),
    }
    KbSaveMerged "kb.save_merged" {
        en: t("Saved. Claude Code\u{2019}s changes to other sections are kept."),
        fr: t("Enregistré. Les modifications de Claude Code dans les autres sections sont conservées."),
    }
    KbScanFound "kb.scan_found" {
        en: p("Found {n} possible duplicate.", "Found {n} possible duplicates."),
        fr: p("{n} doublon possible trouvé.", "{n} doublons possibles trouvés."),
    }
    KbScanShow "kb.scan_show" {
        en: t("Show"),
        fr: t("Afficher"),
    }
    KbScanNone "kb.scan_none" {
        en: t("No possible duplicates found."),
        fr: t("Aucun doublon possible trouvé."),
    }
    QuestionsClosed "questions.closed" {
        en: t("{n} closed"),
        fr: p("{n} close", "{n} closes"),
    }
    QuestionsMoreEpic "questions.more_epic" {
        en: t("{n} more open in the topics of this epic"),
        fr: p("{n} autre en suspens dans les sujets de cet epic", "{n} autres en suspens dans les sujets de cet epic"),
    }
    QuestionsMoreEpicOverdue "questions.more_epic_overdue" {
        en: t("{n} more open in the topics of this epic, {late} overdue"),
        fr: p("{n} autre en suspens dans les sujets de cet epic, en retard", "{n} autres en suspens dans les sujets de cet epic, dont {late} en retard"),
    }
    QuestionsMoreProject "questions.more_project" {
        en: t("{n} more open in this project’s epics and topics"),
        fr: p("{n} autre en suspens dans les epics et sujets de ce projet", "{n} autres en suspens dans les epics et sujets de ce projet"),
    }
    QuestionsMoreProjectOverdue "questions.more_project_overdue" {
        en: t("{n} more open in this project’s epics and topics, {late} overdue"),
        fr: p("{n} autre en suspens dans les epics et sujets de ce projet, en retard", "{n} autres en suspens dans les epics et sujets de ce projet, dont {late} en retard"),
    }
    QuestionsEmpty "questions.empty" {
        en: t("No questions yet. Note what you are waiting to hear."),
        fr: t("Aucune question pour l’instant. Notez ce que vous attendez d’apprendre."),
    }
    QuestionsScope "questions.scope" {
        en: t("{scope} · {counts}"),
        fr: t("{scope} · {counts}"),
    }
    CountQuestionsOpen "count.questions_open" {
        en: t("{n} open"),
        fr: t("{n} en suspens"),
    }
    CountQuestionsClosed "count.questions_closed" {
        en: t("{n} closed"),
        fr: p("{n} close", "{n} closes"),
    }
    QuestionsWholeProject "questions.whole_project" {
        en: t("Whole project"),
        fr: t("Tout le projet"),
    }
    QuestionsNoneOpen "questions.none_open" {
        en: t("No open questions in {name}."),
        fr: t("Aucune question en suspens dans {name}."),
    }
    QuestionsNoneOverdue "questions.none_overdue" {
        en: t("No overdue questions."),
        fr: t("Aucune question en retard."),
    }
    QuestionsNoneClosed "questions.none_closed" {
        en: t("No closed questions yet."),
        fr: t("Aucune question close pour l’instant."),
    }
    QuestionStateOpen "question.state.open" {
        en: t("Open question"),
        fr: t("Question en suspens"),
    }
    QuestionStateAnswered "question.state.answered" {
        en: t("Answered"),
        fr: t("Répondue"),
    }
    QuestionStateDropped "question.state.dropped" {
        en: t("Dropped"),
        fr: t("Abandonnée"),
    }
    QuestionAsked "question.asked" {
        en: t("Asked {name}"),
        fr: t("Posée à : {name}"),
    }
    QuestionBy "question.by" {
        en: t("Answer by {date}"),
        fr: t("Réponse attendue le {date}"),
    }
    QuestionAnsweredBy "question.answered_by" {
        en: t("Answer recorded {date} by {author}"),
        fr: t("Réponse notée le {date} par {author}"),
    }
    QuestionDroppedBy "question.dropped_by" {
        en: t("Dropped {date} by {author}"),
        fr: t("Abandonnée le {date} par {author}"),
    }
    QuestionLogged "question.logged" {
        en: t("Logged as a decision"),
        fr: t("Consignée comme décision"),
    }
    QuestionIn "question.in" {
        en: t("in {level}"),
        fr: t("dans : {level}"),
    }
    QuestionFieldAsked "question.field.asked" {
        en: t("Asked"),
        fr: t("Posée à"),
    }
    QuestionFieldBy "question.field.by" {
        en: t("Answer by"),
        fr: t("Réponse attendue"),
    }
    QuestionMarkAnswered "question.mark_answered" {
        en: t("Mark answered"),
        fr: t("Marquer comme répondue"),
    }
    QuestionEditAnswer "question.edit_answer" {
        en: t("Edit answer"),
        fr: t("Modifier la réponse"),
    }
    QuestionSetDate "question.set_date" {
        en: t("Set answer date…"),
        fr: t("Définir la date de réponse…"),
    }
    QuestionClearDate "question.clear_date" {
        en: t("Clear answer date"),
        fr: t("Effacer la date de réponse"),
    }
    QuestionDrop "question.drop" {
        en: t("Drop question"),
        fr: t("Abandonner la question"),
    }
    QuestionReopen "question.reopen" {
        en: t("Reopen"),
        fr: t("Rouvrir"),
    }
    QuestionMove "question.move" {
        en: t("Move to…"),
        fr: t("Déplacer vers…"),
    }
    QuestionDeleted "question.deleted" {
        en: t("Question deleted."),
        fr: t("Question supprimée."),
    }
    QuestionRestored "question.restored" {
        en: t("Question restored."),
        fr: t("Question restaurée."),
    }
    QuestionCounter "question.counter" {
        en: t("{n} / 300"),
        fr: t("{n} / 300"),
    }
    PersonNone "person.none" {
        en: t("None"),
        fr: t("Personne"),
    }
    CountPersonAsked "count.person_asked" {
        en: p("{n} question to ask", "{n} questions to ask"),
        fr: p("{n} question à poser", "{n} questions à poser"),
    }
    CountPersonReport "count.person_report" {
        en: p("{n} thing to report", "{n} things to report"),
        fr: p("{n} élément à rapporter", "{n} éléments à rapporter"),
    }
    PersonSectionAsked "person.section.asked" {
        en: t("Questions asked"),
        fr: t("Questions posées"),
    }
    PersonSectionReport "person.section.report" {
        en: t("To report"),
        fr: t("À rapporter"),
    }
    ContactSectionTranscripts "contact.section.transcripts" {
        en: t("In transcripts"),
        fr: t("Dans les transcriptions"),
    }
    PersonEmpty "person.empty" {
        en: t("Nothing open with {name}."),
        fr: t("Rien en cours avec : {name}."),
    }
    ReportTo "report.to" {
        en: t("Report to {name}"),
        fr: t("À rapporter à : {name}"),
    }
    ReportPending "report.pending" {
        en: t("Not reported yet"),
        fr: t("Pas encore rapporté"),
    }
    ReportDone "report.done" {
        en: t("Reported {date}"),
        fr: t("Rapporté le {date}"),
    }
    ReportMark "report.mark" {
        en: t("Mark reported"),
        fr: t("Marquer comme rapporté"),
    }
    ReportUnmark "report.unmark" {
        en: t("Mark not reported"),
        fr: t("Marquer comme non rapporté"),
    }
    ReportReportedCount "report.reported_count" {
        en: t("{n} reported"),
        fr: p("{n} rapporté", "{n} rapportés"),
    }
    ReportFilter "report.filter" {
        en: t("Report to: {name}"),
        fr: t("À rapporter à : {name}"),
    }
    ReportFilterAll "report.filter.all" {
        en: t("Report to: anyone"),
        fr: t("À rapporter à : tout le monde"),
    }
    ReportFilterAnyone "report.filter.anyone" {
        en: t("Anyone"),
        fr: t("Tout le monde"),
    }
    ContactPlaceholder "contact.placeholder" {
        en: t("Search contacts"),
        fr: t("Rechercher un contact"),
    }
    ContactNewNamed "contact.new_named" {
        en: t("New contact \"{name}\""),
        fr: t("Nouveau contact : {name}"),
    }
    ContactNewIn "contact.new_in" {
        en: t("in {level}"),
        fr: t("dans : {level}"),
    }
    ContactNewTag "contact.new_tag" {
        en: t("new"),
        fr: t("nouveau"),
    }
    ContactOutOfScope "contact.out_of_scope" {
        en: t("{name} is no longer visible here. Choose again."),
        fr: t("Ce contact n’est plus visible ici : {name}. Choisissez à nouveau."),
    }
    ContactLevelAll "contact.level.all" {
        en: t("All projects"),
        fr: t("Tous les projets"),
    }
    ContactLevelCurrent "contact.level.current" {
        en: t("Current"),
        fr: t("Actuel"),
    }
    ContactMoveBlocked "contact.move.blocked" {
        en: t("Used outside"),
        fr: t("Utilisé ailleurs"),
    }
    ContactMoveRefused "contact.move.refused" {
        en: t("Named outside {level}: {places}. Change those first."),
        fr: t("Cité hors de ce niveau ({level}) : {places}. Modifiez-les d’abord."),
    }
    ContactMovePlace "contact.move.place" {
        en: t("{id} {title} ({field})"),
        fr: t("{id} {title} ({field})"),
    }
    ContactMoveMore "contact.move.more" {
        en: t("+{n} more"),
        fr: p("+{n} autre", "+{n} autres"),
    }
    ContactLifted "contact.lifted" {
        en: t("{name} is now a contact of all projects, so {record} still sees them."),
        fr: t("Contact étendu à tous les projets pour rester visible depuis {record} : {name}."),
    }
    ContactLiftedProject "contact.lifted.project" {
        en: t("{name} is now a contact of project {project}, so {record} still sees them."),
        fr: t("Contact étendu au projet {project} pour rester visible depuis {record} : {name}."),
    }
    ContactLiftKept "contact.lift_kept" {
        en: t("{name} stays a contact of all projects."),
        fr: t("Le contact reste dans tous les projets : {name}."),
    }
    ContactLiftKeptProject "contact.lift_kept.project" {
        en: t("{name} stays a contact of project {project}."),
        fr: t("Le contact reste au niveau du projet {project} : {name}."),
    }
    ContactsTitle "contacts.title" {
        en: t("Contacts"),
        fr: t("Contacts"),
    }
    ContactsCount "contacts.count" {
        en: p("{n} contact", "{n} contacts"),
        fr: p("{n} contact", "{n} contacts"),
    }
    ContactsFilterProject "contacts.filter.project" {
        en: t("This project"),
        fr: t("Ce projet"),
    }
    ContactsFilterAll "contacts.filter.all" {
        en: t("All"),
        fr: t("Tous"),
    }
    ContactsNew "contacts.new" {
        en: t("New contact"),
        fr: t("Nouveau contact"),
    }
    ContactsNewHere "contacts.new_here" {
        en: t("New contact here"),
        fr: t("Nouveau contact ici"),
    }
    ContactsEmpty "contacts.empty" {
        en: t("No contacts yet. A contact is added when you choose who a question is asked of or who to report to."),
        fr: t("Aucun contact pour l’instant. Un contact s’ajoute quand vous choisissez à qui poser une question ou à qui rapporter."),
    }
    ContactsNoMatch "contacts.no_match" {
        en: t("No contact matches \"{query}\"."),
        fr: t("Aucun contact ne correspond à « {query} »."),
    }
    ContactsNoneHere "contacts.none_here" {
        en: t("No contacts in {project}."),
        fr: t("Aucun contact dans {project}."),
    }
    ContactNamePlaceholder "contact.name_placeholder" {
        en: t("Name"),
        fr: t("Nom"),
    }
    ContactNameRequired "contact.name_required" {
        en: t("A contact needs a name."),
        fr: t("Un contact doit avoir un nom."),
    }
    ContactOpenCount "contact.open_count" {
        en: t("{n} open"),
        fr: t("{n} en cours"),
    }
    ContactPropJobTitle "contact.prop.job_title" {
        en: t("Job title"),
        fr: t("Fonction"),
    }
    ContactPropCompany "contact.prop.company" {
        en: t("Company"),
        fr: t("Entreprise"),
    }
    ContactPropLevel "contact.prop.level" {
        en: t("Level"),
        fr: t("Niveau"),
    }
    ContactAddJobTitle "contact.add.job_title" {
        en: t("Job title"),
        fr: t("Fonction"),
    }
    ContactAddCompany "contact.add.company" {
        en: t("Company"),
        fr: t("Entreprise"),
    }
    ContactAddAddress "contact.add.address" {
        en: t("How to address them"),
        fr: t("Comment s’adresser à ce contact"),
    }
    ContactSectionAddress "contact.section.address" {
        en: t("How to address them"),
        fr: t("Comment s’adresser à ce contact"),
    }
    ContactAddressPlaceholder "contact.address_placeholder" {
        en: t("Formal or first name, tone, what to avoid"),
        fr: t("Vouvoiement ou tutoiement, prénom ou nom, ton, ce qu’il faut éviter"),
    }
    ContactAddressCounter "contact.address_counter" {
        en: t("{n} / 500"),
        fr: t("{n} / 500"),
    }
    ContactMeta "contact.meta" {
        en: t("{id} · Added {date} by {author}"),
        fr: t("{id} · Ajouté le {date} par {author}"),
    }
    ContactMetaUpdated "contact.meta_updated" {
        en: t("{id} · Added {date} by {author} · Updated {when}"),
        fr: t("{id} · Ajouté le {date} par {author} · Modifié {when}"),
    }
    ContactScope "contact.scope" {
        en: t("{asked}, {report}"),
        fr: t("{asked}, {report}"),
    }
    ContactScopeProjects "contact.scope_projects" {
        en: t("{asked}, {report} in {n} projects"),
        fr: t("{asked}, {report} dans {n} projets"),
    }
    ContactDuplicate "contact.duplicate" {
        en: t("Another contact is also named {name}, in {level}."),
        fr: t("Un autre contact porte aussi ce nom, dans {level} : {name}."),
    }
    ContactMergeIntoIt "contact.merge_into_it" {
        en: t("Merge into it…"),
        fr: t("Fusionner avec lui…"),
    }
    ContactKeepBoth "contact.keep_both" {
        en: t("Keep both"),
        fr: t("Garder les deux"),
    }
    ContactGo "contact.go" {
        en: t("Go to {name}"),
        fr: t("Ouvrir : {name}"),
    }
    ContactRename "contact.rename" {
        en: t("Rename"),
        fr: t("Renommer"),
    }
    ContactMove "contact.move" {
        en: t("Move to…"),
        fr: t("Déplacer vers…"),
    }
    ContactMerge "contact.merge" {
        en: t("Merge into…"),
        fr: t("Fusionner avec…"),
    }
    ContactDelete "contact.delete" {
        en: t("Delete contact"),
        fr: t("Supprimer le contact"),
    }
    ContactMerged "contact.merged" {
        en: t("Merged into {name}."),
        fr: t("Fusionné avec : {name}."),
    }
    ContactDeleted "contact.deleted" {
        en: t("Contact deleted."),
        fr: t("Contact supprimé."),
    }
    ContactRestored "contact.restored" {
        en: t("Contact restored."),
        fr: t("Contact restauré."),
    }
    ContactInTrash "contact.in_trash" {
        en: t("In the trash"),
        fr: t("Dans la corbeille"),
    }
    DocEditing "doc.editing" {
        en: t("Editing"),
        fr: t("Modification en cours"),
    }
    DocNeeds "doc.needs" {
        en: t("A document needs a title and a summary."),
        fr: t("Un document doit avoir un titre et un résumé."),
    }
    DocSummaryTooLong "doc.summary_too_long" {
        en: t("A summary holds at most 120 characters."),
        fr: t("Un résumé contient au plus 120 caractères."),
    }
    DocGoHeading "doc.go_heading" {
        en: t("Go to heading"),
        fr: t("Aller au titre"),
    }
    DocContents "doc.contents" {
        en: t("Contents"),
        fr: t("Sommaire"),
    }
    DocSectionLines "doc.section_lines" {
        en: p("{n} line", "{n} lines"),
        fr: p("{n} ligne", "{n} lignes"),
    }
    HistoryVersion "history.version" {
        en: t("Version from {datetime} by {author}"),
        fr: t("Version du {datetime} par {author}"),
    }
    HistoryText "history.text" {
        en: t("Text"),
        fr: t("Texte"),
    }
    HistoryChanges "history.changes" {
        en: t("Changes"),
        fr: t("Modifications"),
    }
    HistoryRestore "history.restore" {
        en: t("Restore this version"),
        fr: t("Restaurer cette version"),
    }
    HistoryRestored "history.restored" {
        en: t("Restored the version from {datetime}."),
        fr: t("Version du {datetime} restaurée."),
    }
    HistoryReplaced "history.replaced" {
        en: t("Replaced section {name}"),
        fr: t("Section {name} remplacée"),
    }
    HistoryEditedDocument "history.edited.document" {
        en: t("Edited"),
        fr: t("Modifié"),
    }
    HistoryEditedMemory "history.edited.memory" {
        en: t("Edited"),
        fr: t("Modifiée"),
    }
    HistoryFromFileDocument "history.from_file.document" {
        en: t("Created from file"),
        fr: t("Créé depuis un fichier"),
    }
    HistoryFromFileMemory "history.from_file.memory" {
        en: t("Created from file"),
        fr: t("Créée depuis un fichier"),
    }
    HistoryCreatedDocument "history.created.document" {
        en: t("Created"),
        fr: t("Créé"),
    }
    HistoryCreatedMemory "history.created.memory" {
        en: t("Created"),
        fr: t("Créée"),
    }
    HistoryVerifiedDocument "history.verified.document" {
        en: t("Marked as still true"),
        fr: t("Marqué comme toujours valable"),
    }
    HistoryVerifiedMemory "history.verified.memory" {
        en: t("Marked as still true"),
        fr: t("Marquée comme toujours valable"),
    }
    HistorySupersededDocument "history.superseded.document" {
        en: t("Superseded by {id}"),
        fr: t("Remplacé par {id}"),
    }
    HistorySupersededMemory "history.superseded.memory" {
        en: t("Superseded by {id}"),
        fr: t("Remplacée par {id}"),
    }
    HistoryRetiredDocument "history.retired.document" {
        en: t("Retired"),
        fr: t("Rendu obsolète"),
    }
    HistoryRetiredMemory "history.retired.memory" {
        en: t("Retired"),
        fr: t("Rendue obsolète"),
    }
    HistoryRetiredReasonDocument "history.retired_reason.document" {
        en: t("Retired: {reason}"),
        fr: t("Rendu obsolète\u{a0}: {reason}"),
    }
    HistoryRetiredReasonMemory "history.retired_reason.memory" {
        en: t("Retired: {reason}"),
        fr: t("Rendue obsolète\u{a0}: {reason}"),
    }
    HistoryMadeLiveDocument "history.made_live.document" {
        en: t("Made live again"),
        fr: t("Rétabli"),
    }
    HistoryMadeLiveMemory "history.made_live.memory" {
        en: t("Made live again"),
        fr: t("Rétablie"),
    }
    HistoryMerged "history.merged" {
        en: t("Merged {id} into this"),
        fr: t("Fusion de {id}"),
    }
    FoldersTitle "folders.title" {
        en: t("Working folders"),
        fr: t("Dossiers de travail"),
    }
    FoldersFromEpic "folders.from_epic" {
        en: t("from epic {name}"),
        fr: t("de l\u{2019}epic {name}"),
    }
    FoldersFromProject "folders.from_project" {
        en: t("from project {name}"),
        fr: t("du projet {name}"),
    }
    FoldersAdd "folders.add" {
        en: t("Add folder\u{2026}"),
        fr: t("Ajouter un dossier\u{2026}"),
    }
    FoldersHint "folders.hint" {
        en: t("Claude Code starts in the active folder and can also use the others."),
        fr: t("Claude Code démarre dans le dossier actif et peut aussi utiliser les autres."),
    }
    FoldersNone "folders.none" {
        en: t("No working folder. The terminal will ask where to start."),
        fr: t("Aucun dossier de travail. Le terminal demandera où démarrer."),
    }
    FoldersSet "folders.set" {
        en: t("Set working folder\u{2026}"),
        fr: t("Définir le dossier de travail\u{2026}"),
    }
    FoldersNotFound "folders.not_found" {
        en: t("Not found on this computer"),
        fr: t("Introuvable sur cet ordinateur"),
    }
    FoldersLocate "folders.locate" {
        en: t("Locate\u{2026}"),
        fr: t("Localiser\u{2026}"),
    }
    FoldersNNotFound "folders.n_not_found" {
        en: t("{n} not found"),
        fr: p("{n} introuvable", "{n} introuvables"),
    }
    FoldersAlsoTopic "folders.also_topic" {
        en: t("Also attached to topic {name}."),
        fr: t("Également rattaché au sujet {name}."),
    }
    FoldersAlsoEpic "folders.also_epic" {
        en: t("Also attached to epic {name}."),
        fr: t("Également rattaché à l\u{2019}epic {name}."),
    }
    FoldersAlsoTwo "folders.also_two" {
        en: t("Also attached to {a} and {b}."),
        fr: t("Également rattaché à {a} et à {b}."),
    }
    FoldersAlsoMore "folders.also_more" {
        en: t("Also attached to {a}, {b} and {n} more."),
        fr: p("Également rattaché à {a}, à {b} et à {n} autre.", "Également rattaché à {a}, à {b} et à {n} autres."),
    }
    FoldersAlsoNameTopic "folders.also_name.topic" {
        en: t("topic {name}"),
        fr: t("sujet {name}"),
    }
    FoldersAlsoNameEpic "folders.also_name.epic" {
        en: t("epic {name}"),
        fr: t("epic {name}"),
    }
    FoldersAlsoTip "folders.also.tip" {
        en: t("A session started in this folder outside Acta opens on {level} and is told about both."),
        fr: t("Une session lancée dans ce dossier hors d\u{2019}Acta s\u{2019}ouvre sur\u{a0}: {level}, et est informée des deux."),
    }
    FoldersShowW "folders.show.w" {
        en: t("Show in Explorer"),
        fr: t("Afficher dans l\u{2019}Explorateur"),
    }
    FoldersShowM "folders.show.m" {
        en: t("Reveal in Finder"),
        fr: t("Afficher dans le Finder"),
    }
    FoldersShowL "folders.show.l" {
        en: t("Show in file manager"),
        fr: t("Afficher dans le gestionnaire de fichiers"),
    }
    FoldersCopyPath "folders.copy_path" {
        en: t("Copy path"),
        fr: t("Copier le chemin"),
    }
    FoldersMoveUp "folders.move_up" {
        en: t("Move up"),
        fr: t("Monter"),
    }
    FoldersMoveDown "folders.move_down" {
        en: t("Move down"),
        fr: t("Descendre"),
    }
    FoldersChooseOther "folders.choose_other" {
        en: t("Choose another folder\u{2026}"),
        fr: t("Choisir un autre dossier\u{2026}"),
    }
    FoldersRemoveTopic "folders.remove.topic" {
        en: t("Remove from this topic"),
        fr: t("Retirer de ce sujet"),
    }
    FoldersRemoveEpic "folders.remove.epic" {
        en: t("Remove from this epic"),
        fr: t("Retirer de cet epic"),
    }
    FoldersRemoveProject "folders.remove.project" {
        en: t("Remove from this project"),
        fr: t("Retirer de ce projet"),
    }
    FoldersEditIn "folders.edit_in" {
        en: t("Edit in epic {name}"),
        fr: t("Modifier dans l\u{2019}epic {name}"),
    }
    FoldersRemovedTopic "folders.removed.topic" {
        en: t("{folder} removed from this topic."),
        fr: t("{folder} retiré de ce sujet."),
    }
    FoldersRemovedEpic "folders.removed.epic" {
        en: t("{folder} removed from this epic."),
        fr: t("{folder} retiré de cet epic."),
    }
    FoldersRemovedProject "folders.removed.project" {
        en: t("{folder} removed from this project."),
        fr: t("{folder} retiré de ce projet."),
    }
    FoldersLocatedFor "folders.located_for" {
        en: t("{folder} located for epic {name} and everything under it."),
        fr: t("{folder} localisé pour l\u{2019}epic {name} et tout ce qu\u{2019}il contient."),
    }
    FoldersBulk "folders.bulk" {
        en: p("{n} other folder under {root} was not found either. Apply the same change to it?", "{n} other folders under {root} were not found either. Apply the same change to them?"),
        fr: p("{n} autre dossier sous {root} est également introuvable. Lui appliquer le même changement\u{202f}?", "{n} autres dossiers sous {root} sont également introuvables. Leur appliquer le même changement\u{202f}?"),
    }
    FoldersBulkApply "folders.bulk_apply" {
        en: p("Apply to {n} folder", "Apply to {n} folders"),
        fr: p("Appliquer à {n} dossier", "Appliquer à {n} dossiers"),
    }
    FoldersBulkDone "folders.bulk_done" {
        en: p("{n} folder located.", "{n} folders located."),
        fr: p("{n} dossier localisé.", "{n} dossiers localisés."),
    }
    FoldersPicker "folders.picker" {
        en: t("Choose a working folder"),
        fr: t("Choisir un dossier de travail"),
    }
    FoldersActive "folders.active" {
        en: t("Active"),
        fr: t("Actif"),
    }
    FoldersEdit "folders.edit" {
        en: t("Edit folders\u{2026}"),
        fr: t("Modifier les dossiers\u{2026}"),
    }
    FoldersSettings "folders.settings" {
        en: t("Folder settings\u{2026}"),
        fr: t("Réglages du dossier\u{2026}"),
    }
    FoldersGroupTopic "folders.group.topic" {
        en: t("This topic"),
        fr: t("Ce sujet"),
    }
    FoldersGroupEpic "folders.group.epic" {
        en: t("This epic"),
        fr: t("Cet epic"),
    }
    FoldersGroupProject "folders.group.project" {
        en: t("This project"),
        fr: t("Ce projet"),
    }
    FoldersGroupFromEpic "folders.group.from_epic" {
        en: t("From epic {name}"),
        fr: t("De l\u{2019}epic {name}"),
    }
    FoldersGroupFromProject "folders.group.from_project" {
        en: t("From project {name}"),
        fr: t("Du projet {name}"),
    }
    FoldersNoOwn "folders.no_own" {
        en: t("No folders of its own."),
        fr: t("Aucun dossier propre."),
    }
    FoldersNotFoundShort "folders.not_found_short" {
        en: t("Not found"),
        fr: t("Introuvable"),
    }
    FoldersOtherCheckout "folders.other_checkout" {
        en: t("Another checkout of {name}\u{2019}s repository. Not passed to Claude Code here."),
        fr: t("Autre copie du dépôt de {name}. Non transmise à Claude Code ici."),
    }
    FoldersGitDetached "folders.git.detached" {
        en: t("detached at {commit}"),
        fr: t("détaché sur {commit}"),
    }
    FoldersGitChanged "folders.git.changed" {
        en: t("{n} changed"),
        fr: p("{n} modifié", "{n} modifiés"),
    }
    FoldersGitAutoCommit "folders.git.auto_commit" {
        en: t("Claude Code commits automatically here"),
        fr: t("Claude Code commite automatiquement ici"),
    }
    FoldersGitAutoPush "folders.git.auto_push" {
        en: t("Claude Code commits and pushes automatically here"),
        fr: t("Claude Code commite et pousse automatiquement ici"),
    }
    FoldersName "folders.name" {
        en: t("Name"),
        fr: t("Nom"),
    }
    FoldersIcon "folders.icon" {
        en: t("Icon"),
        fr: t("Icône"),
    }
    FoldersIconAuto "folders.icon.auto" {
        en: t("Automatic"),
        fr: t("Automatique"),
    }
    FoldersIconAutoHint "folders.icon.auto_hint" {
        en: t("Chosen from the folder: worktree, repository or plain folder"),
        fr: t("Choisie d\u{2019}après le dossier\u{a0}: worktree, dépôt ou dossier simple"),
    }
    FoldersIconFolder "folders.icon.folder" {
        en: t("Folder"),
        fr: t("Dossier"),
    }
    FoldersIconRepo "folders.icon.repo" {
        en: t("Git repository"),
        fr: t("Dépôt git"),
    }
    FoldersIconWorktree "folders.icon.worktree" {
        en: t("Git worktree"),
        fr: t("Worktree git"),
    }
    FoldersIconCode "folders.icon.code" {
        en: t("Code"),
        fr: t("Code"),
    }
    FoldersIconDocs "folders.icon.docs" {
        en: t("Documentation"),
        fr: t("Documentation"),
    }
    FoldersIconPackage "folders.icon.package" {
        en: t("Package"),
        fr: t("Paquet"),
    }
    FoldersIconServer "folders.icon.server" {
        en: t("Server"),
        fr: t("Serveur"),
    }
    FoldersIconWeb "folders.icon.web" {
        en: t("Web"),
        fr: t("Web"),
    }
    FoldersIconMobile "folders.icon.mobile" {
        en: t("Mobile"),
        fr: t("Mobile"),
    }
    FoldersIconData "folders.icon.data" {
        en: t("Data"),
        fr: t("Données"),
    }
    FoldersIconLab "folders.icon.lab" {
        en: t("Experiments"),
        fr: t("Expériences"),
    }
    FoldersIconDesign "folders.icon.design" {
        en: t("Design"),
        fr: t("Design"),
    }
    FoldersCommits "folders.commits" {
        en: t("Commits by Claude Code"),
        fr: t("Commits par Claude Code"),
    }
    FoldersCommitManual "folders.commit.manual" {
        en: t("Manual"),
        fr: t("Manuel"),
    }
    FoldersCommitCommit "folders.commit.commit" {
        en: t("Commit"),
        fr: t("Commit"),
    }
    FoldersCommitPush "folders.commit.push" {
        en: t("Commit and push"),
        fr: t("Commit et push"),
    }
    FoldersCommitManualHint "folders.commit.manual_hint" {
        en: t("Claude Code commits only when asked."),
        fr: t("Claude Code ne commite que sur demande."),
    }
    FoldersCommitCommitHint "folders.commit.commit_hint" {
        en: t("Claude Code commits each finished, tested change."),
        fr: t("Claude Code commite chaque modification terminée et testée."),
    }
    FoldersCommitPushHint "folders.commit.push_hint" {
        en: t("Then pushes to the upstream branch, never forced. It stops if a push fails."),
        fr: t("Puis pousse vers la branche amont, jamais en force. Il s\u{2019}arrête si un push échoue."),
    }
    FoldersCommitAsUser "folders.commit.as_user" {
        en: t("Commit in my name, without Co\u{2011}Authored\u{2011}By Claude"),
        fr: t("Commiter en mon nom, sans Co\u{2011}Authored\u{2011}By Claude"),
    }
    FoldersCommitOnDefault "folders.commit.on_default" {
        en: t("Also on {branch}"),
        fr: t("Aussi sur {branch}"),
    }
    FoldersForPage "folders.for_page" {
        en: t("For this page"),
        fr: t("Pour cette page"),
    }
    FoldersForPageInherit "folders.for_page.inherit" {
        en: t("Use folder setting"),
        fr: t("Réglage du dossier"),
    }
    FoldersForPageFolder "folders.for_page.folder" {
        en: t("Folder setting: {mode}."),
        fr: t("Réglage du dossier\u{a0}: {mode}."),
    }
    FoldersForPageFrom "folders.for_page.from" {
        en: t("{from}: {mode}."),
        fr: t("{from}\u{a0}: {mode}."),
    }
    FoldersForPageMenu "folders.for_page.menu" {
        en: t("Commits for this page\u{2026}"),
        fr: t("Commits pour cette page\u{2026}"),
    }
    TerminalRulesOff "terminal.rules_off" {
        en: t("This page’s commit rules do not apply to this session."),
        fr: t("Les règles de commit de cette page ne s’appliquent pas à cette session."),
    }
    TerminalNoRandom "terminal.no_random" {
        en: t("Claude Code was not started: the system could not make a session id. Try again."),
        fr: t("Claude Code n’a pas été lancé : le système n’a pas pu créer d’identifiant de session. Réessayez."),
    }
    FoldersCommitIdentity "folders.commit.identity" {
        en: t("Commits as {name}."),
        fr: t("Commits au nom de\u{a0}: {name}."),
    }
    FoldersCommitNoIdentity "folders.commit.no_identity" {
        en: t("Git has no user name here, so commits will fail."),
        fr: t("Git n\u{2019}a pas de nom d\u{2019}utilisateur ici\u{a0}: les commits échoueront."),
    }
    FoldersCommitFile "folders.commit.file" {
        en: t("Saved in .claude/settings.local.json, kept out of git."),
        fr: t("Enregistré dans .claude/settings.local.json, exclu de git."),
    }
    FoldersCommitTracked "folders.commit.tracked" {
        en: t(".claude/settings.local.json is tracked by git here, so Acta leaves it alone. Claude Code will ask before each commit."),
        fr: t(".claude/settings.local.json est suivi par git ici, Acta n\u{2019}y touche donc pas. Claude Code demandera avant chaque commit."),
    }
    FoldersCommitUserOwn "folders.commit.user_key" {
        en: t("Your own {key} setting is kept."),
        fr: t("Votre propre réglage {key} est conservé."),
    }
    FoldersCommitRootWins "folders.commit.root_wins" {
        en: t("The repository\u{2019}s own attribution setting wins."),
        fr: t("Le réglage attribution du dépôt l\u{2019}emporte."),
    }
    FoldersGitBehind "folders.git.behind" {
        en: t("behind {n}"),
        fr: t("{n} en retard"),
    }
    FoldersGitPull "folders.git.pull" {
        en: t("Pull"),
        fr: t("Pull"),
    }
    FoldersGitFetch "folders.git.fetch" {
        en: t("Fetch"),
        fr: t("Fetch"),
    }
    FoldersGitBranchTip "folders.git.branch_tip" {
        en: t("Switch branch"),
        fr: t("Changer de branche"),
    }
    FoldersGitLocal "folders.git.local" {
        en: t("Branches"),
        fr: t("Branches"),
    }
    FoldersGitRemote "folders.git.remote" {
        en: t("Remote branches"),
        fr: t("Branches distantes"),
    }
    FoldersGitTrack "folders.git.track" {
        en: t("track"),
        fr: t("suivre"),
    }
    FoldersGitNewBranch "folders.git.new_branch" {
        en: t("New branch\u{2026}"),
        fr: t("Nouvelle branche\u{2026}"),
    }
    FoldersGitNewBranchHint "folders.git.new_branch_hint" {
        en: t("Name of the new branch, from the current commit"),
        fr: t("Nom de la nouvelle branche, depuis le commit actuel"),
    }
    FoldersGitCreate "folders.git.create" {
        en: t("Create"),
        fr: t("Créer"),
    }
    FoldersGitPulled "folders.git.pulled" {
        en: p("Pulled {n} commit into {branch}.", "Pulled {n} commits into {branch}."),
        fr: p("{n} commit récupéré dans {branch}.", "{n} commits récupérés dans {branch}."),
    }
    FoldersGitUpToDate "folders.git.up_to_date" {
        en: t("{branch} is up to date."),
        fr: t("{branch} est à jour."),
    }
    FoldersGitErrNoGit "folders.git.err.no_git" {
        en: t("Git is not installed on this computer."),
        fr: t("Git n\u{2019}est pas installé sur cet ordinateur."),
    }
    FoldersGitErrTimedOut "folders.git.err.timed_out" {
        en: t("Git took too long, so Acta stopped it. Nothing was changed."),
        fr: t("Git a mis trop de temps\u{a0}: Acta l\u{2019}a arrêté. Rien n\u{2019}a été modifié."),
    }
    FoldersGitErrNoUpstream "folders.git.err.no_upstream" {
        en: t("{branch} has no upstream branch to pull from. Nothing was changed."),
        fr: t("{branch} n\u{2019}a pas de branche amont d\u{2019}où récupérer. Rien n\u{2019}a été modifié."),
    }
    FoldersGitErrDetached "folders.git.err.detached" {
        en: t("There is no current branch (detached HEAD). Nothing was changed."),
        fr: t("Il n\u{2019}y a pas de branche courante (HEAD détachée). Rien n\u{2019}a été modifié."),
    }
    FoldersGitErrDiverged "folders.git.err.diverged" {
        en: t("{branch} and its upstream have diverged, so it cannot be fast-forwarded. Nothing was changed."),
        fr: t("{branch} et sa branche amont ont divergé\u{a0}: l\u{2019}avance rapide est impossible. Rien n\u{2019}a été modifié."),
    }
    FoldersGitErrLocalChanges "folders.git.err.local_changes" {
        en: t("Local changes in {folder} would be overwritten. Nothing was changed: commit them or set them aside first."),
        fr: t("Des modifications locales de {folder} seraient écrasées. Rien n\u{2019}a été modifié\u{a0}: commitez-les ou mettez-les de côté d\u{2019}abord."),
    }
    FoldersGitErrSignIn "folders.git.err.sign_in" {
        en: t("The remote asks for a sign-in, and Acta never asks for one. Nothing was changed."),
        fr: t("Le dépôt distant demande une connexion, et Acta n\u{2019}en demande jamais. Rien n\u{2019}a été modifié."),
    }
    FoldersGitErrNetwork "folders.git.err.network" {
        en: t("The remote could not be reached. Nothing was changed."),
        fr: t("Le dépôt distant est injoignable. Rien n\u{2019}a été modifié."),
    }
    FoldersGitErrExists "folders.git.err.exists" {
        en: t("A branch named {branch} already exists. Nothing was changed."),
        fr: t("Une branche nommée {branch} existe déjà. Rien n\u{2019}a été modifié."),
    }
    FoldersGitErrInvalidName "folders.git.err.invalid_name" {
        en: t("{branch} is not a valid branch name. Nothing was changed."),
        fr: t("{branch} n\u{2019}est pas un nom de branche valide. Rien n\u{2019}a été modifié."),
    }
    FoldersGitErrNoBranch "folders.git.err.no_branch" {
        en: t("There is no branch {branch}. Nothing was changed."),
        fr: t("Il n\u{2019}y a pas de branche {branch}. Rien n\u{2019}a été modifié."),
    }
    FoldersGitErrElsewhere "folders.git.err.elsewhere" {
        en: t("{branch} is checked out in another worktree. Nothing was changed."),
        fr: t("{branch} est extraite dans un autre worktree. Rien n\u{2019}a été modifié."),
    }
    FoldersGitErrOther "folders.git.err.other" {
        en: t("Git refused, and nothing was changed: {message}"),
        fr: t("Git a refusé, rien n\u{2019}a été modifié\u{a0}: {message}"),
    }
    FoldersGitBusyTitle "folders.git.busy.title" {
        en: t("Claude Code is working in {folder}"),
        fr: t("Claude Code travaille dans {folder}"),
    }
    FoldersGitBusySwitch "folders.git.busy.switch" {
        en: t("Switching to {branch} changes the files under it while it works. It is not told."),
        fr: t("Passer sur {branch} change ses fichiers pendant qu\u{2019}il travaille. Il n\u{2019}en est pas informé."),
    }
    FoldersGitBusyPull "folders.git.busy.pull" {
        en: t("Pulling changes the files under it while it works. It is not told."),
        fr: t("Le pull change ses fichiers pendant qu\u{2019}il travaille. Il n\u{2019}en est pas informé."),
    }
    FoldersGitBusyConfirmSwitch "folders.git.busy.confirm_switch" {
        en: t("Switch anyway"),
        fr: t("Changer quand même"),
    }
    FoldersGitBusyConfirmPull "folders.git.busy.confirm_pull" {
        en: t("Pull anyway"),
        fr: t("Pull quand même"),
    }
    TerminalTitle "terminal.title" {
        en: t("Terminal"),
        fr: t("Terminal"),
    }
    TerminalOnTopic "terminal.on_topic" {
        en: t("{id} {name}"),
        fr: t("{id} {name}"),
    }
    TerminalOnEpic "terminal.on_epic" {
        en: t("{id} {name}"),
        fr: t("{id} {name}"),
    }
    TerminalOnProject "terminal.on_project" {
        en: t("project {name}"),
        fr: t("projet {name}"),
    }
    TerminalEnded "terminal.ended" {
        en: t("Session ended. {keys} to restart."),
        fr: t("Session terminée. {keys} pour relancer."),
    }
    TerminalEndedOnce "terminal.ended_once" {
        en: t("Session ended."),
        fr: t("Session terminée."),
    }
    TerminalAskTitle "terminal.ask.title" {
        en: t("Where should Claude Code start?"),
        fr: t("Où Claude Code doit-il démarrer\u{202f}?"),
    }
    TerminalAskTopic "terminal.ask.topic" {
        en: t("{name} has no working folder, and neither has its epic or its project."),
        fr: t("{name} n\u{2019}a pas de dossier de travail, son epic et son projet non plus."),
    }
    TerminalAskEpic "terminal.ask.epic" {
        en: t("{name} has no working folder, and neither has its project."),
        fr: t("{name} n\u{2019}a pas de dossier de travail, son projet non plus."),
    }
    TerminalAskProject "terminal.ask.project" {
        en: t("{name} has no working folder yet."),
        fr: t("{name} n\u{2019}a pas encore de dossier de travail."),
    }
    TerminalAskSave "terminal.ask.save" {
        en: t("Save as the working folder of project {name}"),
        fr: t("Enregistrer comme dossier de travail du projet {name}"),
    }
    TerminalAskUnsaved "terminal.ask.unsaved" {
        en: t("If not saved, it is used until Acta quits."),
        fr: t("S\u{2019}il n\u{2019}est pas enregistré, il est utilisé jusqu\u{2019}à la fermeture d\u{2019}Acta."),
    }
    TerminalAskChoose "terminal.ask.choose" {
        en: t("Choose a folder\u{2026}"),
        fr: t("Choisir un dossier\u{2026}"),
    }
    TerminalMissingTitle "terminal.missing.title" {
        en: t("The working folder was not found"),
        fr: t("Le dossier de travail est introuvable"),
    }
    TerminalMissingLocate "terminal.missing.locate" {
        en: t("Locate folder\u{2026}"),
        fr: t("Localiser le dossier\u{2026}"),
    }
    TerminalLeftOut "terminal.left_out" {
        en: t("{folder} was not found and was left out of this session."),
        fr: t("{folder} est introuvable et n\u{2019}a pas été inclus dans cette session."),
    }
    TerminalLocated "terminal.located" {
        en: t("{folder} located. Restart the terminal to include it."),
        fr: t("{folder} localisé. Redémarrez le terminal pour l\u{2019}inclure."),
    }
    TerminalRestartTitle "terminal.restart.title" {
        en: t("Restart the terminal?"),
        fr: t("Redémarrer le terminal\u{202f}?"),
    }
    TerminalRestartBody "terminal.restart.body" {
        en: t("Claude Code is still running in it."),
        fr: t("Claude Code y est encore en cours d\u{2019}exécution."),
    }
    TerminalRestartConfirm "terminal.restart.confirm" {
        en: t("Restart"),
        fr: t("Redémarrer"),
    }
    TerminalMissingBodyTopic "terminal.missing.body.topic" {
        en: t("Claude Code was not started: the active folder of topic {name} is not on this computer."),
        fr: t("Claude Code n\u{2019}a pas été lancé\u{a0}: le dossier actif du sujet {name} n\u{2019}est pas sur cet ordinateur."),
    }
    TerminalMissingBodyEpic "terminal.missing.body.epic" {
        en: t("Claude Code was not started: the active folder of epic {name} is not on this computer."),
        fr: t("Claude Code n\u{2019}a pas été lancé\u{a0}: le dossier actif de l\u{2019}epic {name} n\u{2019}est pas sur cet ordinateur."),
    }
    TerminalMissingBodyProject "terminal.missing.body.project" {
        en: t("Claude Code was not started: the active folder of project {name} is not on this computer."),
        fr: t("Claude Code n\u{2019}a pas été lancé\u{a0}: le dossier actif du projet {name} n\u{2019}est pas sur cet ordinateur."),
    }
    TerminalMissingOther "terminal.missing.other" {
        en: t("Or start in another folder:"),
        fr: t("Ou démarrer dans un autre dossier\u{a0}:"),
    }
    TerminalRunningIn "terminal.running_in" {
        en: t("(running in {name})"),
        fr: t("(lancé dans {name})"),
    }
    TerminalCloseTitle "terminal.close.title" {
        en: t("Close the terminal?"),
        fr: t("Fermer le terminal\u{202f}?"),
    }
    TerminalCloseBody "terminal.close.body" {
        en: t("Claude Code is still running in it."),
        fr: t("Claude Code y est encore en cours d\u{2019}exécution."),
    }
    TerminalCloseConfirm "terminal.close.confirm" {
        en: t("Close terminal"),
        fr: t("Fermer le terminal"),
    }
    QuitTitle "quit.title" {
        en: t("Quit Acta?"),
        fr: t("Quitter Acta\u{202f}?"),
    }
    QuitBody "quit.body" {
        en: t("Claude Code is still running in the terminal of {project}."),
        fr: t("Claude Code est encore en cours d\u{2019}exécution dans le terminal de {project}."),
    }
    QuitInstalling "quit.installing" {
        en: t("{name} is still installing. It goes on after Acta quits, but its log is lost."),
        fr: t("{name} est encore en cours d\u{2019}installation. Elle continue après la fermeture d\u{2019}Acta, mais son journal est perdu."),
    }
    QuitConfirm "quit.confirm" {
        en: t("Quit"),
        fr: t("Quitter"),
    }
    ChatTitle "chat.title" {
        en: t("Chat"),
        fr: t("Chat"),
    }
    ChatOpenBrowser "chat.open_browser" {
        en: t("Open in browser"),
        fr: t("Ouvrir dans le navigateur"),
    }
    ChatReload "chat.reload" {
        en: t("Reload"),
        fr: t("Recharger"),
    }
    ChatHelp "chat.help" {
        en: t("Sign-in help"),
        fr: t("Aide à la connexion"),
    }
    ChatStartTitle "chat.start.title" {
        en: t("Chat with Claude"),
        fr: t("Discuter avec Claude"),
    }
    ChatStartBody "chat.start.body" {
        en: t("claude.ai in a panel, signed in with your own account. Acta never reads the page."),
        fr: t("claude.ai dans un panneau, avec votre propre compte. Acta ne lit jamais la page."),
    }
    ChatStartMemory "chat.start.memory" {
        en: t("Uses about 400 MB of memory once opened."),
        fr: t("Utilise environ 400\u{202f}Mo de mémoire une fois ouvert."),
    }
    ChatStartHere "chat.start.here" {
        en: t("Open claude.ai here"),
        fr: t("Ouvrir claude.ai ici"),
    }
    ChatStartBrowser "chat.start.browser" {
        en: t("Open in your browser"),
        fr: t("Ouvrir dans votre navigateur"),
    }
    ChatStarting "chat.starting" {
        en: t("Opening claude.ai\u{2026}"),
        fr: t("Ouverture de claude.ai\u{2026}"),
    }
    ChatSignin "chat.signin" {
        en: t("Sign in by email: open the link, then type the code it shows here. Google or Apple sign-in may be refused."),
        fr: t("Connectez-vous par e-mail\u{a0}: ouvrez le lien, puis saisissez ici le code affiché. La connexion Google ou Apple peut être refusée."),
    }
    ChatHidden "chat.hidden" {
        en: t("The chat is hidden while this is open."),
        fr: t("Le chat est masqué tant que ceci est ouvert."),
    }
    ChatRuntimeTitle "chat.runtime.title" {
        en: t("The chat panel needs WebView2"),
        fr: t("Le panneau de chat a besoin de WebView2"),
    }
    ChatRuntimeBody "chat.runtime.body" {
        en: t("WebView2 is not installed, so claude.ai cannot show here. Everything else works."),
        fr: t("WebView2 n\u{2019}est pas installé\u{a0}: claude.ai ne peut pas s\u{2019}afficher ici. Tout le reste fonctionne."),
    }
    ChatRuntimeGet "chat.runtime.get" {
        en: t("Get WebView2"),
        fr: t("Obtenir WebView2"),
    }
    ChatBrowser "chat.browser" {
        en: t("Open claude.ai in your browser"),
        fr: t("Ouvrir claude.ai dans votre navigateur"),
    }
    ChatFailedTitle "chat.failed.title" {
        en: t("claude.ai could not be opened here"),
        fr: t("claude.ai n\u{2019}a pas pu être ouvert ici"),
    }
    ChatFailedOffline "chat.failed.offline" {
        en: t("There is no connection."),
        fr: t("Il n\u{2019}y a pas de connexion."),
    }
    ChatSignout "chat.signout" {
        en: t("Sign out and clear chat data\u{2026}"),
        fr: t("Se déconnecter et effacer les données du chat\u{2026}"),
    }
    ChatSignoutTitle "chat.signout.title" {
        en: t("Sign out and clear chat data?"),
        fr: t("Se déconnecter et effacer les données du chat\u{202f}?"),
    }
    ChatSignoutBody "chat.signout.body" {
        en: t("Signs you out of claude.ai here. Your conversations stay in your Claude account."),
        fr: t("Vous déconnecte de claude.ai ici. Vos conversations restent dans votre compte Claude."),
    }
    ChatSignoutConfirm "chat.signout.confirm" {
        en: t("Sign out and clear"),
        fr: t("Se déconnecter et effacer"),
    }
    CommonMore "common.more" {
        en: t("More"),
        fr: t("Plus"),
    }
    ChatClearFailed "chat.clear_failed" {
        en: t("The chat data could not be deleted. Acta tries again at the next start."),
        fr: t("Les données du chat n\u{2019}ont pas pu être supprimées. Acta réessaiera au prochain démarrage."),
    }
    TabOpenNew "tab.open_new" {
        en: t("Open in new tab"),
        fr: t("Ouvrir dans un nouvel onglet"),
    }
    TabClose "tab.close" {
        en: t("Close tab"),
        fr: t("Fermer l\u{2019}onglet"),
    }
    TabCloseOthers "tab.close_others" {
        en: t("Close other tabs"),
        fr: t("Fermer les autres onglets"),
    }
    TabReopen "tab.reopen" {
        en: t("Reopen closed tab"),
        fr: t("Rouvrir l\u{2019}onglet fermé"),
    }
    ViewProjects "view.projects" {
        en: t("Projects"),
        fr: t("Projets"),
    }
    AreaLeft "area.left" {
        en: t("Left sidebar"),
        fr: t("Barre latérale gauche"),
    }
    AreaRight "area.right" {
        en: t("Right sidebar"),
        fr: t("Barre latérale droite"),
    }
    AreaBottom "area.bottom" {
        en: t("Bottom panel"),
        fr: t("Panneau du bas"),
    }
    AreaPage "area.page" {
        en: t("Page area"),
        fr: t("Zone des pages"),
    }
    AreaHideLeft "area.hide.left" {
        en: t("Hide left sidebar"),
        fr: t("Masquer la barre latérale gauche"),
    }
    AreaHideRight "area.hide.right" {
        en: t("Hide right sidebar"),
        fr: t("Masquer la barre latérale droite"),
    }
    AreaHideBottom "area.hide.bottom" {
        en: t("Hide bottom panel"),
        fr: t("Masquer le panneau du bas"),
    }
    AreaEmpty "area.empty" {
        en: t("Drag a view here, or move one from the palette."),
        fr: t("Faites glisser une vue ici, ou déplacez-en une depuis la palette."),
    }
    ViewActions "view.actions" {
        en: t("View actions"),
        fr: t("Actions de la vue"),
    }
    ViewMoveLeft "view.move_left" {
        en: t("Move to left sidebar"),
        fr: t("Déplacer dans la barre latérale gauche"),
    }
    ViewMoveRight "view.move_right" {
        en: t("Move to right sidebar"),
        fr: t("Déplacer dans la barre latérale droite"),
    }
    ViewMoveBottom "view.move_bottom" {
        en: t("Move to bottom panel"),
        fr: t("Déplacer dans le panneau du bas"),
    }
    ViewMovePage "view.move_page" {
        en: t("Move to page area"),
        fr: t("Déplacer dans la zone des pages"),
    }
    ViewSplitOff "view.split_off" {
        en: t("Split from group"),
        fr: t("Séparer du groupe"),
    }
    ViewHide "view.hide" {
        en: t("Hide"),
        fr: t("Masquer"),
    }
    LayoutMenu "layout.menu" {
        en: t("Layout"),
        fr: t("Disposition"),
    }
    LayoutGroup "layout.group" {
        en: t("Group {n}"),
        fr: t("Groupe {n}"),
    }
    LayoutWebviewHidden "layout.webview_hidden" {
        en: t("Hidden while you rearrange the layout."),
        fr: t("Masqué pendant la réorganisation de la disposition."),
    }
    LayoutMovedLeft "layout.moved.left" {
        en: t("View moved to the left sidebar: {view}"),
        fr: t("Vue déplacée dans la barre latérale gauche\u{a0}: {view}"),
    }
    LayoutMovedRight "layout.moved.right" {
        en: t("View moved to the right sidebar: {view}"),
        fr: t("Vue déplacée dans la barre latérale droite\u{a0}: {view}"),
    }
    LayoutMovedBottom "layout.moved.bottom" {
        en: t("View moved to the bottom panel: {view}"),
        fr: t("Vue déplacée dans le panneau du bas\u{a0}: {view}"),
    }
    LayoutMovedPage "layout.moved.page" {
        en: t("View moved to the page area: {view}"),
        fr: t("Vue déplacée dans la zone des pages\u{a0}: {view}"),
    }
    LayoutHidden "layout.hidden" {
        en: t("View hidden: {view}"),
        fr: t("Vue masquée\u{a0}: {view}"),
    }
    LayoutResetDone "layout.reset_done" {
        en: t("Layout reset."),
        fr: t("Disposition réinitialisée."),
    }
    LayoutNoRoom "layout.no_room" {
        en: t("Not enough room: {reason}"),
        fr: t("Pas assez de place\u{a0}: {reason}"),
    }
    LayoutNoRoomLeft "layout.no_room.left" {
        en: t("the window is too narrow for both sidebars."),
        fr: t("la fenêtre est trop étroite pour les deux barres latérales."),
    }
    LayoutNoRoomHideRight "layout.no_room.hide_right" {
        en: t("Hide the right sidebar and move"),
        fr: t("Masquer la barre latérale droite et déplacer"),
    }
    PaletteRecent "palette.recent" {
        en: t("Recent"),
        fr: t("Récents"),
    }
    PaletteTopics "palette.topics" {
        en: t("Topics"),
        fr: t("Sujets"),
    }
    PaletteCommands "palette.commands" {
        en: t("Commands"),
        fr: t("Commandes"),
    }
    PaletteProjects "palette.projects" {
        en: t("Projects"),
        fr: t("Projets"),
    }
    PaletteEpics "palette.epics" {
        en: t("Epics"),
        fr: t("Epics"),
    }
    PaletteContent "palette.content" {
        en: t("In content"),
        fr: t("Dans le contenu"),
    }
    PaletteHintOpen "palette.hint.open" {
        en: t("{keys} open"),
        fr: t("{keys} ouvrir"),
    }
    PaletteHintTab "palette.hint.tab" {
        en: t("{keys} open in new tab"),
        fr: t("{keys} ouvrir dans un nouvel onglet"),
    }
    PaletteHintCreate "palette.hint.create" {
        en: t("{keys} create"),
        fr: t("{keys} créer"),
    }
    PaletteHintChoose "palette.hint.choose" {
        en: t("{keys} choose"),
        fr: t("{keys} choisir"),
    }
    PaletteHintClose "palette.hint.close" {
        en: t("{keys} close"),
        fr: t("{keys} fermer"),
    }
    PaletteNone "palette.none" {
        en: t("Nothing matches \"{query}\". {keys} creates a topic with this title."),
        fr: t("Aucun résultat pour «\u{202f}{query}\u{202f}». {keys} crée un sujet avec ce titre."),
    }
    PaletteSearchFailed "palette.search_failed" {
        en: t("Search failed. Try again."),
        fr: t("La recherche a échoué. Réessayez."),
    }
    PaletteNoChoice "palette.no_choice" {
        en: t("Nothing matches \"{query}\"."),
        fr: t("Aucun résultat pour «\u{202f}{query}\u{202f}»."),
    }
    CmdGoTopic "cmd.go_topic" {
        en: t("Go to topic\u{2026}"),
        fr: t("Aller au sujet\u{2026}"),
    }
    CmdCapture "cmd.capture" {
        en: t("Capture a note"),
        fr: t("Saisir une note"),
    }
    CmdNewTopic "cmd.new_topic" {
        en: t("New topic"),
        fr: t("Nouveau sujet"),
    }
    CmdGoInbox "cmd.go_inbox" {
        en: t("Go to inbox"),
        fr: t("Aller à la boîte de réception"),
    }
    CmdShowBlocked "cmd.show_blocked" {
        en: t("Show blocked topics"),
        fr: t("Afficher les sujets bloqués"),
    }
    CmdShowIdle "cmd.show_idle" {
        en: t("Show topics with no activity"),
        fr: t("Afficher les sujets sans activité"),
    }
    CmdShowDoneWeek "cmd.show_done_week" {
        en: t("Show topics done in the last 7 days"),
        fr: t("Afficher les sujets terminés ces 7 derniers jours"),
    }
    CmdShowDecidedWeek "cmd.show_decided_week" {
        en: t("Show topics with a decision in the last 7 days"),
        fr: t("Afficher les sujets avec une décision ces 7 derniers jours"),
    }
    CmdShowCreatedWeek "cmd.show_created_week" {
        en: t("Show topics created in the last 7 days"),
        fr: t("Afficher les sujets créés ces 7 derniers jours"),
    }
    CmdShowToCheck "cmd.show_to_check" {
        en: t("Show knowledge to check"),
        fr: t("Afficher les connaissances à vérifier"),
    }
    CmdShowInactive "cmd.show_inactive" {
        en: t("Show superseded and retired"),
        fr: t("Afficher les éléments remplacés et obsolètes"),
    }
    CmdShowQuestionsLate "cmd.show_questions_late" {
        en: t("Show questions past their answer date"),
        fr: t("Afficher les questions dont la date de réponse est passée"),
    }
    CmdOverviewMore "cmd.overview_more" {
        en: t("Overview: Show more"),
        fr: t("Vue d\u{2019}ensemble\u{a0}: afficher plus"),
    }
    CmdOverviewLess "cmd.overview_less" {
        en: t("Overview: Show less"),
        fr: t("Vue d\u{2019}ensemble\u{a0}: afficher moins"),
    }
    CmdBack "cmd.back" {
        en: t("Back"),
        fr: t("Précédent"),
    }
    CmdForward "cmd.forward" {
        en: t("Forward"),
        fr: t("Suivant"),
    }
    CmdUndo "cmd.undo" {
        en: t("Undo"),
        fr: t("Annuler"),
    }
    CmdRedo "cmd.redo" {
        en: t("Redo"),
        fr: t("Rétablir"),
    }
    CmdZoom "cmd.zoom" {
        en: t("Maximize focused area"),
        fr: t("Agrandir au maximum la zone active"),
    }
    CmdSetStatus "cmd.set_status" {
        en: t("Set status: {status}"),
        fr: t("Définir le statut\u{a0}: {status}"),
    }
    CmdDueSet "cmd.due_set" {
        en: t("Set due date\u{2026}"),
        fr: t("Définir l\u{2019}échéance\u{2026}"),
    }
    CmdDueClear "cmd.due_clear" {
        en: t("Clear due date"),
        fr: t("Effacer l\u{2019}échéance"),
    }
    CmdQuestionsOpen "cmd.questions_open" {
        en: t("Go to questions"),
        fr: t("Aller aux questions"),
    }
    CmdReportSet "cmd.report_set" {
        en: t("Set Report to…"),
        fr: t("Définir « À rapporter à »…"),
    }
    CmdReportClear "cmd.report_clear" {
        en: t("Clear Report to"),
        fr: t("Effacer « À rapporter à »"),
    }
    CmdReported "cmd.reported" {
        en: t("Mark reported"),
        fr: t("Marquer comme rapporté"),
    }
    CmdUnreported "cmd.unreported" {
        en: t("Mark not reported"),
        fr: t("Marquer comme non rapporté"),
    }
    CmdQuestionAnswer "cmd.question_answer" {
        en: t("Mark question answered"),
        fr: t("Marquer la question comme répondue"),
    }
    CmdQuestionEdit "cmd.question_edit" {
        en: t("Edit question"),
        fr: t("Modifier la question"),
    }
    CmdQuestionDate "cmd.question_date" {
        en: t("Set answer date…"),
        fr: t("Définir la date de réponse…"),
    }
    CmdQuestionDateClear "cmd.question_date_clear" {
        en: t("Clear answer date"),
        fr: t("Effacer la date de réponse"),
    }
    CmdQuestionDrop "cmd.question_drop" {
        en: t("Drop question"),
        fr: t("Abandonner la question"),
    }
    CmdQuestionReopen "cmd.question_reopen" {
        en: t("Reopen question"),
        fr: t("Rouvrir la question"),
    }
    CmdQuestionMove "cmd.question_move" {
        en: t("Move question to…"),
        fr: t("Déplacer la question vers…"),
    }
    CmdQuestionDelete "cmd.question_delete" {
        en: t("Delete question"),
        fr: t("Supprimer la question"),
    }
    CmdContactsOpen "cmd.contacts_open" {
        en: t("Go to contacts"),
        fr: t("Aller aux contacts"),
    }
    CmdContactGo "cmd.contact_go" {
        en: t("Go to contact…"),
        fr: t("Aller à un contact…"),
    }
    CmdContactNew "cmd.contact_new" {
        en: t("New contact"),
        fr: t("Nouveau contact"),
    }
    CmdContactRename "cmd.contact_rename" {
        en: t("Rename contact"),
        fr: t("Renommer le contact"),
    }
    CmdContactJobTitle "cmd.contact_job_title" {
        en: t("Set job title…"),
        fr: t("Définir la fonction…"),
    }
    CmdContactCompany "cmd.contact_company" {
        en: t("Set company…"),
        fr: t("Définir l’entreprise…"),
    }
    CmdContactAddress "cmd.contact_address" {
        en: t("Edit how to address them"),
        fr: t("Modifier comment s’adresser à ce contact"),
    }
    CmdContactMove "cmd.contact_move" {
        en: t("Move contact to…"),
        fr: t("Déplacer le contact vers…"),
    }
    CmdContactMerge "cmd.contact_merge" {
        en: t("Merge contact into…"),
        fr: t("Fusionner le contact avec…"),
    }
    CmdContactDelete "cmd.contact_delete" {
        en: t("Delete contact"),
        fr: t("Supprimer le contact"),
    }
    CmdProfileName "cmd.profile_name" {
        en: t("Set your name"),
        fr: t("Définir votre nom"),
    }
    CmdProfileJobTitle "cmd.profile_job_title" {
        en: t("Set your job title"),
        fr: t("Définir votre fonction"),
    }
    CmdSettings "cmd.settings" {
        en: t("Open settings"),
        fr: t("Ouvrir les paramètres"),
    }
    CmdTheme "cmd.theme" {
        en: t("Theme: {value}"),
        fr: t("Thème\u{a0}: {value}"),
    }
    CmdTextSize "cmd.text_size" {
        en: t("Text size: {value}"),
        fr: t("Taille du texte\u{a0}: {value}"),
    }
    CmdSectionsCollapse "cmd.sections_collapse" {
        en: t("Collapse all sections"),
        fr: t("Replier toutes les sections"),
    }
    CmdSectionsExpand "cmd.sections_expand" {
        en: t("Expand all sections"),
        fr: t("Déplier toutes les sections"),
    }
    CmdZoomIn "cmd.zoom_in" {
        en: t("Zoom in"),
        fr: t("Zoom avant"),
    }
    CmdZoomOut "cmd.zoom_out" {
        en: t("Zoom out"),
        fr: t("Zoom arrière"),
    }
    CmdZoomReset "cmd.zoom_reset" {
        en: t("Reset zoom"),
        fr: t("Réinitialiser le zoom"),
    }
    CmdZoomTo "cmd.zoom_to" {
        en: t("Zoom: {value}"),
        fr: t("Zoom\u{a0}: {value}"),
    }
    CmdLanguage "cmd.language" {
        en: t("Language: {value}"),
        fr: t("Langue\u{a0}: {value}"),
    }
    CmdNewProject "cmd.new_project" {
        en: t("New project\u{2026}"),
        fr: t("Nouveau projet\u{2026}"),
    }
    CmdTreeCollapseAll "cmd.tree_collapse_all" {
        en: t("Projects: Collapse all"),
        fr: t("Projets\u{a0}: tout replier"),
    }
    CmdNewEpic "cmd.new_epic" {
        en: t("New epic\u{2026}"),
        fr: t("Nouvel epic\u{2026}"),
    }
    CmdSwitchProject "cmd.switch_project" {
        en: t("Switch project\u{2026}"),
        fr: t("Changer de projet\u{2026}"),
    }
    CmdViewShow "cmd.view_show" {
        en: t("{view}: Show"),
        fr: t("{view}\u{a0}: afficher"),
    }
    CmdViewHide "cmd.view_hide" {
        en: t("{view}: Hide"),
        fr: t("{view}\u{a0}: masquer"),
    }
    CmdViewLeft "cmd.view_left" {
        en: t("{view}: Move to left sidebar"),
        fr: t("{view}\u{a0}: déplacer dans la barre latérale gauche"),
    }
    CmdViewRight "cmd.view_right" {
        en: t("{view}: Move to right sidebar"),
        fr: t("{view}\u{a0}: déplacer dans la barre latérale droite"),
    }
    CmdViewBottom "cmd.view_bottom" {
        en: t("{view}: Move to bottom panel"),
        fr: t("{view}\u{a0}: déplacer dans le panneau du bas"),
    }
    CmdViewPage "cmd.view_page" {
        en: t("{view}: Move to page area"),
        fr: t("{view}\u{a0}: déplacer dans la zone des pages"),
    }
    CmdViewSplitOff "cmd.view_split_off" {
        en: t("{view}: Split from group"),
        fr: t("{view}\u{a0}: séparer du groupe"),
    }
    CmdSplitRight "cmd.split_right" {
        en: t("Split right"),
        fr: t("Diviser vers la droite"),
    }
    CmdSplitDown "cmd.split_down" {
        en: t("Split down"),
        fr: t("Diviser vers le bas"),
    }
    CmdTabNextGroup "cmd.tab_next_group" {
        en: t("Move tab to next group"),
        fr: t("Déplacer l’onglet dans le groupe suivant"),
    }
    CmdTabPrevGroup "cmd.tab_prev_group" {
        en: t("Move tab to previous group"),
        fr: t("Déplacer l’onglet dans le groupe précédent"),
    }
    CmdJoinGroups "cmd.join_groups" {
        en: t("Join groups"),
        fr: t("Réunir les groupes"),
    }
    CmdNextArea "cmd.next_area" {
        en: t("Focus next area"),
        fr: t("Aller à la zone suivante"),
    }
    CmdPrevArea "cmd.prev_area" {
        en: t("Focus previous area"),
        fr: t("Aller à la zone précédente"),
    }
    CmdGrowArea "cmd.grow_area" {
        en: t("Grow focused area"),
        fr: t("Agrandir la zone active"),
    }
    CmdShrinkArea "cmd.shrink_area" {
        en: t("Shrink focused area"),
        fr: t("Réduire la zone active"),
    }
    CmdLayoutUndo "cmd.layout_undo" {
        en: t("Undo layout change"),
        fr: t("Annuler le changement de disposition"),
    }
    CmdLayoutReset "cmd.layout_reset" {
        en: t("Reset layout"),
        fr: t("Réinitialiser la disposition"),
    }
    CmdSetup "cmd.setup" {
        en: t("Set up Claude Code"),
        fr: t("Configurer Claude Code"),
    }
    CmdRestartUpdate "cmd.restart_update" {
        en: t("Restart to update"),
        fr: t("Redémarrer pour mettre à jour"),
    }
    CmdTerminalLarger "cmd.terminal_larger" {
        en: t("Increase terminal text size"),
        fr: t("Augmenter la taille du texte du terminal"),
    }
    CmdTerminalSmaller "cmd.terminal_smaller" {
        en: t("Decrease terminal text size"),
        fr: t("Réduire la taille du texte du terminal"),
    }
    CmdAutoMemoryOff "cmd.auto_memory_off" {
        en: t("Turn off Claude Code\u{2019}s own memory in attached folders"),
        fr: t("Désactiver la mémoire propre à Claude Code dans les dossiers rattachés"),
    }
    CmdAutoMemoryOn "cmd.auto_memory_on" {
        en: t("Leave Claude Code\u{2019}s own memory on in attached folders"),
        fr: t("Laisser active la mémoire propre à Claude Code dans les dossiers rattachés"),
    }
    CmdShortcuts "cmd.shortcuts" {
        en: t("Keyboard shortcuts"),
        fr: t("Raccourcis clavier"),
    }
    CmdKbOpen "cmd.kb_open" {
        en: t("Open document or memory\u{2026}"),
        fr: t("Ouvrir un document ou une mémoire\u{2026}"),
    }
    CmdKbGo "cmd.kb_go" {
        en: t("Go to knowledge base"),
        fr: t("Aller aux connaissances"),
    }
    CmdKbSearch "cmd.kb_search" {
        en: t("Search knowledge\u{2026}"),
        fr: t("Rechercher dans les connaissances\u{2026}"),
    }
    CmdKbReview "cmd.kb_review" {
        en: t("Review memories written by Claude Code"),
        fr: t("Revoir les mémoires écrites par Claude Code"),
    }
    CmdKbFromFile "cmd.kb_from_file" {
        en: t("New document from file\u{2026}"),
        fr: t("Nouveau document depuis un fichier\u{2026}"),
    }
    CmdKbToMemory "cmd.kb_to_memory" {
        en: t("Change kind to memory"),
        fr: t("Convertir en mémoire"),
    }
    CmdKbToDocument "cmd.kb_to_document" {
        en: t("Change kind to document"),
        fr: t("Convertir en document"),
    }
    CmdKbVerify "cmd.kb_verify" {
        en: t("Mark as still true"),
        fr: t("Marquer comme toujours valable"),
    }
    CmdKbRetire "cmd.kb_retire" {
        en: t("Mark as no longer true"),
        fr: t("Marquer comme obsolète"),
    }
    CmdKbMakeLive "cmd.kb_make_live" {
        en: t("Make live again"),
        fr: t("Rétablir"),
    }
    CmdKbMerge "cmd.kb_merge" {
        en: t("Merge into\u{2026}"),
        fr: t("Fusionner dans\u{2026}"),
    }
    CmdKbKeepBoth "cmd.kb_keep_both" {
        en: t("Keep both {a} and {b}"),
        fr: t("Garder les deux\u{a0}: {a} et {b}"),
    }
    CmdKbReplace "cmd.kb_replace" {
        en: t("Replace {id} with this"),
        fr: t("Remplacer {id} par celle-ci"),
    }
    CmdKbFindDuplicates "cmd.kb_find_duplicates" {
        en: t("Find duplicate memories"),
        fr: t("Trouver les mémoires en double"),
    }
    CmdGoHeading "cmd.go_heading" {
        en: t("Go to heading\u{2026}"),
        fr: t("Aller au titre\u{2026}"),
    }
    CmdSaveFile "cmd.save_file" {
        en: t("Save as file\u{2026}"),
        fr: t("Enregistrer comme fichier\u{2026}"),
    }
    CmdAttach "cmd.attach" {
        en: t("Attach files\u{2026}"),
        fr: t("Joindre des fichiers\u{2026}"),
    }
    CmdAttachmentSave "cmd.attachment_save" {
        en: t("Save file as\u{2026}"),
        fr: t("Enregistrer le fichier sous\u{2026}"),
    }
    CmdAttachmentOpen "cmd.attachment_open" {
        en: t("Open file in another app"),
        fr: t("Ouvrir le fichier dans une autre application"),
    }
    CmdExport "cmd.export" {
        en: t("Back up\u{2026}"),
        fr: t("Sauvegarder\u{2026}"),
    }
    CmdHandover "cmd.handover" {
        en: t("Hand over topics\u{2026}"),
        fr: t("Transmettre des sujets\u{2026}"),
    }
    CmdImport "cmd.import" {
        en: t("Import\u{2026}"),
        fr: t("Importer\u{2026}"),
    }
    CmdSnapshot "cmd.snapshot" {
        en: t("Restore from snapshot\u{2026}"),
        fr: t("Restaurer depuis un instantané\u{2026}"),
    }
    CmdFoldersAdd "cmd.folders_add" {
        en: t("Add working folder\u{2026}"),
        fr: t("Ajouter un dossier de travail\u{2026}"),
    }
    CmdFoldersShow "cmd.folders_show" {
        en: t("Show working folders"),
        fr: t("Afficher les dossiers de travail"),
    }
    CmdFolderUp "cmd.folder_up" {
        en: t("Move folder up"),
        fr: t("Monter le dossier"),
    }
    CmdFolderDown "cmd.folder_down" {
        en: t("Move folder down"),
        fr: t("Descendre le dossier"),
    }
    CmdFolderLocate "cmd.folder_locate" {
        en: t("Locate folder\u{2026}"),
        fr: t("Localiser le dossier\u{2026}"),
    }
    CmdFolderCopy "cmd.folder_copy" {
        en: t("Copy folder path"),
        fr: t("Copier le chemin du dossier"),
    }
    CmdFolderShowW "cmd.folder_show.w" {
        en: t("Show folder in Explorer"),
        fr: t("Afficher le dossier dans l\u{2019}Explorateur"),
    }
    CmdFolderShowM "cmd.folder_show.m" {
        en: t("Reveal folder in Finder"),
        fr: t("Afficher le dossier dans le Finder"),
    }
    CmdFolderShowL "cmd.folder_show.l" {
        en: t("Show folder in file manager"),
        fr: t("Afficher le dossier dans le gestionnaire de fichiers"),
    }
    CmdFolderRemoveTopic "cmd.folder_remove.topic" {
        en: t("Remove folder from this topic"),
        fr: t("Retirer le dossier de ce sujet"),
    }
    CmdFolderRemoveEpic "cmd.folder_remove.epic" {
        en: t("Remove folder from this epic"),
        fr: t("Retirer le dossier de cet epic"),
    }
    CmdFolderRemoveProject "cmd.folder_remove.project" {
        en: t("Remove folder from this project"),
        fr: t("Retirer le dossier de ce projet"),
    }
    CmdFoldersBulk "cmd.folders_bulk" {
        en: p("Apply the same change to {n} folder", "Apply the same change to {n} folders"),
        fr: p("Appliquer le même changement à {n} dossier", "Appliquer le même changement à {n} dossiers"),
    }
    CmdFolderSwitch "cmd.folder_switch" {
        en: t("Switch active folder\u{2026}"),
        fr: t("Changer de dossier actif\u{2026}"),
    }
    CmdFolderActive "cmd.folder_active" {
        en: t("Make folder active"),
        fr: t("Rendre le dossier actif"),
    }
    CmdFolderSettings "cmd.folder_settings" {
        en: t("Folder settings\u{2026}"),
        fr: t("Réglages du dossier\u{2026}"),
    }
    CmdCommitMode "cmd.commit_mode" {
        en: t("Set commit mode\u{2026}"),
        fr: t("Définir le mode de commit\u{2026}"),
    }
    CmdCommitModeManual "cmd.commit_mode.manual" {
        en: t("Manual"),
        fr: t("Manuel"),
    }
    CmdCommitModeCommit "cmd.commit_mode.commit" {
        en: t("Commit automatically"),
        fr: t("Commiter automatiquement"),
    }
    CmdCommitModePush "cmd.commit_mode.push" {
        en: t("Commit and push automatically"),
        fr: t("Commiter et pousser automatiquement"),
    }
    CmdFolderPull "cmd.folder_pull" {
        en: t("Pull active folder"),
        fr: t("Pull du dossier actif"),
    }
    CmdFolderFetch "cmd.folder_fetch" {
        en: t("Fetch active folder"),
        fr: t("Fetch du dossier actif"),
    }
    CmdFolderBranch "cmd.folder_branch" {
        en: t("Switch branch of active folder\u{2026}"),
        fr: t("Changer de branche du dossier actif\u{2026}"),
    }
    CmdDictate "cmd.dictate" {
        en: t("Dictate"),
        fr: t("Dicter"),
    }
    CmdDictateStop "cmd.dictate_stop" {
        en: t("Stop dictating"),
        fr: t("Arrêter la dictée"),
    }
    CmdVoiceSettings "cmd.voice_settings" {
        en: t("Voice settings"),
        fr: t("Paramètres de la voix"),
    }
    SlashH1 "slash.h1" {
        en: t("Heading 1"),
        fr: t("Titre 1"),
    }
    SlashH2 "slash.h2" {
        en: t("Heading 2"),
        fr: t("Titre 2"),
    }
    SlashH3 "slash.h3" {
        en: t("Heading 3"),
        fr: t("Titre 3"),
    }
    SlashBullets "slash.bullets" {
        en: t("Bulleted list"),
        fr: t("Liste à puces"),
    }
    SlashNumbers "slash.numbers" {
        en: t("Numbered list"),
        fr: t("Liste numérotée"),
    }
    SlashTasks "slash.tasks" {
        en: t("Task list"),
        fr: t("Liste de tâches"),
    }
    SlashQuote "slash.quote" {
        en: t("Quote"),
        fr: t("Citation"),
    }
    SlashCode "slash.code" {
        en: t("Code block"),
        fr: t("Bloc de code"),
    }
    SlashTable "slash.table" {
        en: t("Table"),
        fr: t("Tableau"),
    }
    SlashDivider "slash.divider" {
        en: t("Divider"),
        fr: t("Séparateur"),
    }
    ReadyTitle "ready.title" {
        en: t("Ready for Claude Code"),
        fr: t("Prêt pour Claude Code"),
    }
    ReadyHint "ready.hint" {
        en: t("What Claude Code uses on this computer. Nothing is installed without your click."),
        fr: t("Ce que Claude Code utilise sur cet ordinateur. Rien n\u{2019}est installé sans votre clic."),
    }
    ReadyClaude "ready.claude" {
        en: t("Claude Code"),
        fr: t("Claude Code"),
    }
    ReadyClaudeWhy "ready.claude.why" {
        en: t("Runs in Acta\u{2019}s terminal and does the work. Required."),
        fr: t("S\u{2019}exécute dans le terminal d\u{2019}Acta et fait le travail. Requis."),
    }
    ReadySignin "ready.signin" {
        en: t("Signed in to Claude"),
        fr: t("Connecté à Claude"),
    }
    ReadySigninWhy "ready.signin.why" {
        en: t("Claude Code needs your Claude subscription. You sign in once, in Acta\u{2019}s terminal."),
        fr: t("Claude Code a besoin de votre abonnement Claude. Vous vous connectez une fois, dans le terminal d\u{2019}Acta."),
    }
    ReadyGit "ready.git" {
        en: t("Git"),
        fr: t("Git"),
    }
    ReadyGitWhy "ready.git.why" {
        en: t("Commits, branches and worktrees. Recommended."),
        fr: t("Commits, branches et worktrees. Recommandé."),
    }
    ReadyGitWhyWindows "ready.git.why_windows" {
        en: t("Commits and branches, and Git Bash, the shell Claude Code prefers on Windows. Recommended."),
        fr: t("Commits et branches, et Git Bash, le shell que Claude Code préfère sous Windows. Recommandé."),
    }
    ReadyGh "ready.gh" {
        en: t("GitHub CLI"),
        fr: t("GitHub CLI"),
    }
    ReadyGhWhy "ready.gh.why" {
        en: t("Lets Claude Code open pull requests and read issues on GitHub. Optional."),
        fr: t("Permet à Claude Code d\u{2019}ouvrir des pull requests et de lire les issues sur GitHub. Facultatif."),
    }
    ReadyStateFound "ready.state.found" {
        en: t("{version}"),
        fr: t("{version}"),
    }
    ReadyStateWithBash "ready.state.with_bash" {
        en: t("{version} · with Git Bash"),
        fr: t("{version} · avec Git Bash"),
    }
    ReadyStateWithoutBash "ready.state.without_bash" {
        en: t("{version} · without Git Bash: Claude Code will use PowerShell"),
        fr: t("{version} · sans Git Bash\u{a0}: Claude Code utilisera PowerShell"),
    }
    ReadyStateMissing "ready.state.missing" {
        en: t("Not installed"),
        fr: t("Non installé"),
    }
    ReadyStateMissingOptional "ready.state.missing_optional" {
        en: t("Not installed · optional"),
        fr: t("Non installé · facultatif"),
    }
    ReadyStateOutdated "ready.state.outdated" {
        en: t("{version} · {minimum} or later needed"),
        fr: t("{version} · {minimum} ou ultérieure requise"),
    }
    ReadyStateInstalling "ready.state.installing" {
        en: t("Installing\u{2026} {elapsed}"),
        fr: t("Installation\u{2026} {elapsed}"),
    }
    ReadyStateUpdating "ready.state.updating" {
        en: t("Updating\u{2026} {elapsed}"),
        fr: t("Mise à jour\u{2026} {elapsed}"),
    }
    ReadyStateTerminal "ready.state.terminal" {
        en: t("Finish in the terminal"),
        fr: t("Terminez dans le terminal"),
    }
    ReadyStateMacos "ready.state.macos" {
        en: t("Finish in the macOS window"),
        fr: t("Terminez dans la fenêtre de macOS"),
    }
    ReadyStateFailed "ready.state.failed" {
        en: t("Install failed"),
        fr: t("Échec de l\u{2019}installation"),
    }
    ReadyStateSignedIn "ready.state.signed_in" {
        en: t("Signed in"),
        fr: t("Connecté"),
    }
    ReadyStateApiKeyUsed "ready.state.api_key" {
        en: t("Using an API key"),
        fr: t("Clé API utilisée"),
    }
    ReadyStateApiKeyTip "ready.state.api_key.tip" {
        en: t("Acta works best with a Claude subscription."),
        fr: t("Acta fonctionne au mieux avec un abonnement Claude."),
    }
    ReadyStateSignedOut "ready.state.signed_out" {
        en: t("Not signed in"),
        fr: t("Non connecté"),
    }
    ReadyInstall "ready.install" {
        en: t("Install\u{2026}"),
        fr: t("Installer\u{2026}"),
    }
    ReadyUpdate "ready.update" {
        en: t("Update\u{2026}"),
        fr: t("Mettre à jour\u{2026}"),
    }
    ReadySigninButton "ready.signin_button" {
        en: t("Sign in\u{2026}"),
        fr: t("Se connecter\u{2026}"),
    }
    ReadySigninNeedsClaude "ready.signin.needs_claude" {
        en: t("Install Claude Code first"),
        fr: t("Installez d\u{2019}abord Claude Code"),
    }
    ReadyShowCommand "ready.show_command" {
        en: t("Show command"),
        fr: t("Afficher la commande"),
    }
    ReadyDownload "ready.download" {
        en: t("Open download page"),
        fr: t("Ouvrir la page de téléchargement"),
    }
    ReadyWingetInstead "ready.winget_instead" {
        en: t("Install with winget instead"),
        fr: t("Installer avec winget à la place"),
    }
    ReadyShowTerminal "ready.show_terminal" {
        en: t("Show terminal"),
        fr: t("Afficher le terminal"),
    }
    ReadyShowLog "ready.show_log" {
        en: t("Show log"),
        fr: t("Afficher le journal"),
    }
    ReadyHideLog "ready.hide_log" {
        en: t("Hide log"),
        fr: t("Masquer le journal"),
    }
    ReadyCopyLog "ready.copy_log" {
        en: t("Copy log"),
        fr: t("Copier le journal"),
    }
    ReadyCopyCommand "ready.copy_command" {
        en: t("Copy command"),
        fr: t("Copier la commande"),
    }
    ReadyCheckAgain "ready.check_again" {
        en: t("Check again"),
        fr: t("Vérifier à nouveau"),
    }
    ReadyOneAtATime "ready.one_at_a_time" {
        en: t("One install at a time"),
        fr: t("Une installation à la fois"),
    }
    ReadyFailedExit "ready.failed.exit" {
        en: t("The installer stopped with code {code}."),
        fr: t("Le programme d\u{2019}installation s\u{2019}est arrêté avec le code {code}."),
    }
    ReadyFailedNotFound "ready.failed.not_found" {
        en: t("Installed, but Acta cannot find {name} yet. Restart Acta."),
        fr: t("Installé, mais Acta ne trouve pas encore {name}. Redémarrez Acta."),
    }
    ReadyFailedNoStart "ready.failed.no_start" {
        en: t("Could not start the installer."),
        fr: t("Impossible de lancer le programme d\u{2019}installation."),
    }
    ReadyNoManager "ready.no_manager" {
        en: t("No package manager Acta can use was found here. Install {name} from its download page, then check again."),
        fr: t("Aucun gestionnaire de paquets utilisable par Acta n\u{2019}a été trouvé. Installez {name} depuis sa page de téléchargement, puis vérifiez à nouveau."),
    }
    ReadyDialogInstall "ready.dialog.install" {
        en: t("Install {name}?"),
        fr: t("Installer {name}\u{202f}?"),
    }
    ReadyDialogUpdate "ready.dialog.update" {
        en: t("Update {name}?"),
        fr: t("Mettre à jour {name}\u{202f}?"),
    }
    ReadyFromVendor "ready.from.vendor" {
        en: t("Acta runs {name}\u{2019}s official installer, exactly as its documentation gives it."),
        fr: t("Acta exécute le programme d\u{2019}installation officiel de {name}, tel que le donne sa documentation."),
    }
    ReadyFromWinget "ready.from.winget" {
        en: t("Acta runs Windows Package Manager (winget), which downloads {name} from its publisher and checks it against the hash in winget\u{2019}s catalogue."),
        fr: t("Acta exécute le gestionnaire de paquets de Windows (winget), qui télécharge {name} depuis son éditeur et le vérifie avec l\u{2019}empreinte du catalogue de winget."),
    }
    ReadyFromHomebrew "ready.from.homebrew" {
        en: t("Acta runs Homebrew, which downloads {name} and checks it."),
        fr: t("Acta exécute Homebrew, qui télécharge {name} et le vérifie."),
    }
    ReadyFromApple "ready.from.apple" {
        en: t("macOS installs Apple\u{2019}s Command Line Tools, which include Git, in its own window."),
        fr: t("macOS installe les Command Line Tools d\u{2019}Apple, qui contiennent Git, dans sa propre fenêtre."),
    }
    ReadyFromSystem "ready.from.system" {
        en: t("Your system\u{2019}s package manager installs it, in Acta\u{2019}s terminal. It asks for your password there; Acta never sees it."),
        fr: t("Le gestionnaire de paquets de votre système l\u{2019}installe, dans le terminal d\u{2019}Acta. Il y demande votre mot de passe\u{202f}; Acta ne le voit jamais."),
    }
    ReadyScopeUser "ready.scope.user" {
        en: t("For you only. No administrator rights needed."),
        fr: t("Pour vous seulement. Aucun droit d\u{2019}administrateur nécessaire."),
    }
    ReadyScopeUserUac "ready.scope.user_uac" {
        en: t("For you only. Windows may still ask for permission."),
        fr: t("Pour vous seulement. Windows peut tout de même demander une autorisation."),
    }
    ReadyScopeSystem "ready.scope.system" {
        en: t("For all users of this computer. Administrator rights needed."),
        fr: t("Pour tous les utilisateurs de cet ordinateur. Droits d\u{2019}administrateur nécessaires."),
    }
    ReadyAgreements "ready.agreements" {
        en: t("Installing accepts the publisher\u{2019}s licence and the terms of winget\u{2019}s catalogue."),
        fr: t("Installer vaut acceptation de la licence de l\u{2019}éditeur et des conditions du catalogue de winget."),
    }
    ReadyUpdatesSelf "ready.updates.self" {
        en: t("Claude Code then updates itself."),
        fr: t("Claude Code se met ensuite à jour tout seul."),
    }
    ReadyUpdatesWinget "ready.updates.winget" {
        en: t("Updates come from winget, not from Acta."),
        fr: t("Les mises à jour viennent de winget, pas d\u{2019}Acta."),
    }
    ReadyUpdatesHomebrew "ready.updates.homebrew" {
        en: t("Updates come from Homebrew, not from Acta."),
        fr: t("Les mises à jour viennent de Homebrew, pas d\u{2019}Acta."),
    }
    ReadyUpdatesApple "ready.updates.apple" {
        en: t("Updates come from macOS Software Update."),
        fr: t("Les mises à jour viennent de la mise à jour de logiciels de macOS."),
    }
    ReadyUpdatesSystem "ready.updates.system" {
        en: t("Updates come with your system\u{2019}s updates, not from Acta."),
        fr: t("Les mises à jour arrivent avec celles de votre système, pas d\u{2019}Acta."),
    }
    ReadyUninstall "ready.uninstall" {
        en: t("To remove it later, use {manager}; removing Acta leaves it installed."),
        fr: t("Pour le retirer plus tard, utilisez {manager}\u{202f}; désinstaller Acta le laisse en place."),
    }
    ReadyUninstallNative "ready.uninstall.native" {
        en: t("the steps on Claude Code\u{2019}s setup page"),
        fr: t("les étapes de la page d\u{2019}installation de Claude Code"),
    }
    ReadyDialogCommand "ready.dialog.command" {
        en: t("Command"),
        fr: t("Commande"),
    }
    ReadyDialogConfirmInstall "ready.dialog.confirm_install" {
        en: t("Install"),
        fr: t("Installer"),
    }
    ReadyDialogConfirmUpdate "ready.dialog.confirm_update" {
        en: t("Update"),
        fr: t("Mettre à jour"),
    }
    ReadyDialogConfirmTerminal "ready.dialog.confirm_terminal" {
        en: t("Open in terminal"),
        fr: t("Ouvrir dans le terminal"),
    }
    ReadySigninHint "ready.signin.hint" {
        en: t("A terminal opens with Claude Code. Follow its steps in your browser; Acta never sees your password or token."),
        fr: t("Un terminal s\u{2019}ouvre avec Claude Code. Suivez ses étapes dans votre navigateur\u{202f}; Acta ne voit jamais votre mot de passe ni votre jeton."),
    }
    SettingsAppearance "settings.appearance" {
        en: t("Appearance"),
        fr: t("Apparence"),
    }
    SettingsProfile "settings.profile" {
        en: t("Profile"),
        fr: t("Profil"),
    }
    SettingsProfileHint "settings.profile.hint" {
        en: t("Claude Code sees your name and job title."),
        fr: t("Claude Code voit votre nom et votre fonction."),
    }
    SettingsProfileName "settings.profile.name" {
        en: t("Name"),
        fr: t("Nom"),
    }
    SettingsProfileNameHint "settings.profile.name_hint" {
        en: t("Shown on what you write."),
        fr: t("Affiché sur ce que vous écrivez."),
    }
    SettingsProfileJobTitle "settings.profile.job_title" {
        en: t("Job title"),
        fr: t("Fonction"),
    }
    SettingsTheme "settings.theme" {
        en: t("Theme"),
        fr: t("Thème"),
    }
    SettingsThemeSystem "settings.theme.system" {
        en: t("System"),
        fr: t("Système"),
    }
    SettingsThemeLight "settings.theme.light" {
        en: t("Light"),
        fr: t("Clair"),
    }
    SettingsThemeDark "settings.theme.dark" {
        en: t("Dark"),
        fr: t("Sombre"),
    }
    SettingsLanguage "settings.language" {
        en: t("Language"),
        fr: t("Langue"),
    }
    SettingsLanguageHint "settings.language.hint" {
        en: t("What you and Claude Code write is never translated."),
        fr: t("Ce que vous et Claude Code écrivez n\u{2019}est jamais traduit."),
    }
    SettingsZoom "settings.zoom" {
        en: t("Zoom"),
        fr: t("Zoom"),
    }
    SettingsZoomHint "settings.zoom.hint" {
        en: t("Everything in the window."),
        fr: t("Tout le contenu de la fenêtre."),
    }
    SettingsTextSize "settings.text_size" {
        en: t("Text size"),
        fr: t("Taille du texte"),
    }
    SettingsTextSizeHint "settings.text_size.hint" {
        en: t("Timelines, notes and documents."),
        fr: t("Journaux, notes et documents."),
    }
    SettingsTextSizeSmall "settings.text_size.small" {
        en: t("Small"),
        fr: t("Petit"),
    }
    SettingsTextSizeDefault "settings.text_size.default" {
        en: t("Default"),
        fr: t("Normal"),
    }
    SettingsTextSizeLarge "settings.text_size.large" {
        en: t("Large"),
        fr: t("Grand"),
    }
    SettingsLayout "settings.layout" {
        en: t("Layout"),
        fr: t("Disposition"),
    }
    SettingsLayoutDesc "settings.layout.desc" {
        en: t("Puts every view back in its default place."),
        fr: t("Remet chaque vue à sa place par défaut."),
    }
    SettingsTerminalSize "settings.terminal_size" {
        en: t("Terminal text size"),
        fr: t("Taille du texte du terminal"),
    }
    SettingsFolders "settings.folders" {
        en: t("Working folders"),
        fr: t("Dossiers de travail"),
    }
    SettingsAutoMemory "settings.auto_memory" {
        en: t("Turn off Claude Code\u{2019}s own memory in attached folders"),
        fr: t("Désactiver la mémoire propre à Claude Code dans les dossiers rattachés"),
    }
    SettingsAutoMemoryHint "settings.auto_memory.hint" {
        en: t("When a folder is attached, Acta writes autoMemoryEnabled: false to its .claude/settings.local.json, so that what Claude Code learns is kept in Acta, where you can read it."),
        fr: t("Quand un dossier est rattaché, Acta écrit autoMemoryEnabled: false dans son .claude/settings.local.json, afin que ce que Claude Code apprend soit conservé dans Acta, où vous pouvez le lire."),
    }
    SettingsNotFound "settings.not_found" {
        en: t("Folders not found"),
        fr: t("Dossiers introuvables"),
    }
    SettingsAutoCommit "settings.auto_commit" {
        en: t("Automatic commits"),
        fr: t("Commits automatiques"),
    }
    SettingsAutoCommitHint "settings.auto_commit.hint" {
        en: t("Default for folders that commit automatically."),
        fr: t("Par défaut pour les dossiers qui commitent automatiquement."),
    }
    SettingsClaude "settings.claude" {
        en: t("Claude Code"),
        fr: t("Claude Code"),
    }
    SettingsCheckFiles "settings.check.files" {
        en: t("Plugin files written"),
        fr: t("Fichiers du plugin écrits"),
    }
    SettingsCheckPlugin "settings.check.plugin" {
        en: t("Plugin installed"),
        fr: t("Plugin installé"),
    }
    SettingsCheckRule "settings.check.rule" {
        en: t("Permission rules added"),
        fr: t("Règles d\u{2019}autorisation ajoutées"),
    }
    SettingsCheckDone "settings.check.done" {
        en: t("Done"),
        fr: t("Fait"),
    }
    SettingsCheckMissing "settings.check.missing" {
        en: t("Missing"),
        fr: t("À faire"),
    }
    SettingsCheckUnknown "settings.check.unknown" {
        en: t("Could not check"),
        fr: t("Vérification impossible"),
    }
    SettingsStatusReady "settings.status.ready" {
        en: t("Acta is set up in Claude Code"),
        fr: t("Acta est configuré dans Claude Code"),
    }
    SettingsStatusPartial "settings.status.partial" {
        en: p("Setup incomplete: {n} of 3 steps done", "Setup incomplete: {n} of 3 steps done"),
        fr: p("Configuration incomplète\u{a0}: {n} étape sur 3 faite", "Configuration incomplète\u{a0}: {n} étapes sur 3 faites"),
    }
    SettingsStatusUnknown "settings.status.unknown" {
        en: t("Could not check the setup"),
        fr: t("Impossible de vérifier la configuration"),
    }
    SettingsSetup "settings.setup" {
        en: t("Set up Claude Code"),
        fr: t("Configurer Claude Code"),
    }
    SettingsSetupAgain "settings.setup_again" {
        en: t("Run setup again"),
        fr: t("Relancer la configuration"),
    }
    SettingsSetupRemove "settings.setup_remove" {
        en: t("Remove from Claude Code"),
        fr: t("Retirer de Claude Code"),
    }
    SettingsSetupHint "settings.setup.hint" {
        en: t("Lets Claude Code read and update your projects in Acta."),
        fr: t("Permet à Claude Code de lire et de mettre à jour vos projets dans Acta."),
    }
    SettingsSetupWhat "settings.setup.what" {
        en: t("What setup changes"),
        fr: t("Ce que change la configuration"),
    }
    SettingsSetupDetails "settings.setup.details" {
        en: t("Setup installs Acta\u{2019}s plugin in Claude Code and writes to ~/.claude/settings.json: three permission rules that let Claude Code use Acta, its browser and its vault without asking, rules that stop it reading or editing Acta\u{2019}s own data files, and Acta\u{2019}s status line (after your own status line, if you have one). It also turns Claude Code\u{2019}s own memory off in the open project\u{2019}s folders. Remove undoes all of it."),
        fr: t("La configuration installe le plugin d\u{2019}Acta dans Claude Code et écrit dans ~/.claude/settings.json\u{a0}: trois règles d\u{2019}autorisation qui permettent à Claude Code d\u{2019}utiliser Acta, son navigateur et ses accès sans demander, des règles qui l\u{2019}empêchent de lire ou de modifier les fichiers de données d\u{2019}Acta, et la ligne d\u{2019}état d\u{2019}Acta (après votre propre ligne d\u{2019}état, si vous en avez une). Elle désactive aussi la mémoire propre à Claude Code dans les dossiers du projet ouvert. Retirer annule tout cela."),
    }
    SettingsRemoveTitle "settings.remove.title" {
        en: t("Remove Acta from Claude Code?"),
        fr: t("Retirer Acta de Claude Code\u{202f}?"),
    }
    SettingsRemoveBody "settings.remove.body" {
        en: t("Removes Acta\u{2019}s plugin, permission rules and status line from Claude Code, and turns its own memory back on. Your projects stay in Acta."),
        fr: t("Retire de Claude Code le plugin, les règles d\u{2019}autorisation et la ligne d\u{2019}état d\u{2019}Acta, et réactive sa propre mémoire. Vos projets restent dans Acta."),
    }
    SettingsRemoveConfirm "settings.remove.confirm" {
        en: t("Remove"),
        fr: t("Retirer"),
    }
    SettingsData "settings.data" {
        en: t("Data"),
        fr: t("Données"),
    }
    SettingsExportLast "settings.export.last" {
        en: t("Last backup: {days}"),
        fr: t("Dernière sauvegarde\u{a0}: {days}"),
    }
    SettingsExportNever "settings.export.never" {
        en: t("Never backed up"),
        fr: t("Jamais sauvegardé"),
    }
    SettingsResetLabel "settings.reset.label" {
        en: t("All data"),
        fr: t("Toutes les données"),
    }
    SettingsReset "settings.reset" {
        en: t("Reset Acta\u{2026}"),
        fr: t("Réinitialiser Acta\u{2026}"),
    }
    SettingsSnapshotsToday "settings.snapshots.today" {
        en: p("{n} snapshot, from today, {time}", "{n} snapshots, newest today, {time}"),
        fr: p("{n} instantané, d\u{2019}aujourd\u{2019}hui à {time}", "{n} instantanés, le plus récent d\u{2019}aujourd\u{2019}hui à {time}"),
    }
    SettingsSnapshotsOlder "settings.snapshots.older" {
        en: p("{n} snapshot, from {datetime}", "{n} snapshots, newest {datetime}"),
        fr: p("{n} instantané, du {datetime}", "{n} instantanés, le plus récent du {datetime}"),
    }
    SettingsSnapshots "settings.snapshots" {
        en: t("Snapshots"),
        fr: t("Instantanés"),
    }
    SettingsRestore "settings.restore" {
        en: t("Restore\u{2026}"),
        fr: t("Restaurer\u{2026}"),
    }
    SettingsTrashCount "settings.trash_count" {
        en: p("{n} item", "{n} items"),
        fr: p("{n} élément", "{n} éléments"),
    }
    SettingsDatabase "settings.database" {
        en: t("Database"),
        fr: t("Base de données"),
    }
    SettingsAttachments "settings.attachments" {
        en: t("Attached files: {size} in {count}"),
        fr: t("Fichiers joints\u{a0}: {size} dans {count}"),
    }
    SettingsChat "settings.chat" {
        en: t("Chat"),
        fr: t("Chat"),
    }
    SettingsChatData "settings.chat_data" {
        en: t("Chat data"),
        fr: t("Données du chat"),
    }
    SettingsAbout "settings.about" {
        en: t("About"),
        fr: t("À propos"),
    }
    SettingsReleaseNotes "settings.release_notes" {
        en: t("Release notes"),
        fr: t("Notes de version"),
    }
    SettingsLicences "settings.licences" {
        en: t("Licences"),
        fr: t("Licences"),
    }
    SettingsLicencesHint "settings.licences.hint" {
        en: t("JetBrains Mono under the SIL Open Font License, Lucide under ISC."),
        fr: t("JetBrains Mono sous licence SIL Open Font License, Lucide sous licence ISC."),
    }
    SettingsLicencesHintLinux "settings.licences.hint_linux" {
        en: t("Inter and JetBrains Mono under the SIL Open Font License, Lucide under ISC."),
        fr: t("Inter et JetBrains Mono sous licence SIL Open Font License, Lucide sous licence ISC."),
    }
    StatusbarNotSetUp "statusbar.not_set_up" {
        en: t("Claude Code: not set up"),
        fr: t("Claude Code\u{a0}: non configuré"),
    }
    StatusbarNotFound "statusbar.not_found" {
        en: t("Claude Code: not found"),
        fr: t("Claude Code\u{a0}: introuvable"),
    }
    StatusbarNoFolder "statusbar.no_folder" {
        en: t("Claude Code: no folder"),
        fr: t("Claude Code\u{a0}: aucun dossier"),
    }
    StatusbarReady "statusbar.ready" {
        en: t("Claude Code: ready"),
        fr: t("Claude Code\u{a0}: prêt"),
    }
    StatusbarLastWrote "statusbar.last_wrote" {
        en: t("Last wrote {when} in {topic}"),
        fr: t("Dernière écriture {when} dans {topic}"),
    }
    StatusbarVersion "statusbar.version" {
        en: t("Acta {version}"),
        fr: t("Acta {version}"),
    }
    StatusClaudeMissing "status.claude.missing" {
        en: t("Claude Code: not installed"),
        fr: t("Claude Code\u{a0}: non installé"),
    }
    ZoomStatus "zoom.status" {
        en: t("Zoom {value}"),
        fr: t("Zoom {value}"),
    }
    ZoomStatusTip "zoom.status.tip" {
        en: t("Reset to 100%"),
        fr: t("Revenir à 100\u{202f}%"),
    }
    ZoomLimited "zoom.limited" {
        en: t("You chose {chosen}. {applied} is the most this window can show."),
        fr: t("Vous avez choisi {chosen}. Cette fenêtre ne peut pas afficher plus de {applied}."),
    }
    StatusClaudeSignedOut "status.claude.signed_out" {
        en: t("Claude Code: not signed in"),
        fr: t("Claude Code\u{a0}: non connecté"),
    }
    UpdateReady "update.ready" {
        en: t("Restart to update"),
        fr: t("Redémarrer pour mettre à jour"),
    }
    UpdateDone "update.done" {
        en: t("Updated to {version}"),
        fr: t("Mise à jour {version} installée"),
    }
    UpdateFailed "update.failed" {
        en: t("Update failed"),
        fr: t("Échec de la mise à jour"),
    }
    UpdateManual "update.manual" {
        en: t("Download manually"),
        fr: t("Télécharger manuellement"),
    }
    UpdaterChecking "updater.checking" {
        en: t("Checking for updates\u{2026}"),
        fr: t("Recherche de mises à jour\u{2026}"),
    }
    UpdaterDownloading "updater.downloading" {
        en: t("Downloading update\u{2026}"),
        fr: t("Téléchargement de la mise à jour\u{2026}"),
    }
    UpdaterRestarting "updater.restarting" {
        en: t("Restarting\u{2026}"),
        fr: t("Redémarrage\u{2026}"),
    }
    ExportTitle "export.title" {
        en: t("Back up"),
        fr: t("Sauvegarder"),
    }
    ExportScopeAll "export.scope.all" {
        en: t("Everything"),
        fr: t("Tout"),
    }
    ExportScopeProject "export.scope.project" {
        en: t("This project"),
        fr: t("Ce projet"),
    }
    ExportIncludeFiles "export.include_files" {
        en: t("Include attached files ({size})"),
        fr: t("Inclure les fichiers joints ({size})"),
    }
    ExportTooLarge "export.too_large" {
        en: t("With its files this backup would be about {size}, more than an import can read ({limit}). Back up without files: their names and sizes stay."),
        fr: t("Avec ses fichiers, cette sauvegarde ferait environ {size}, plus qu\u{2019}un import ne peut en lire ({limit}). Sauvegardez sans les fichiers\u{a0}: leurs noms et tailles sont conservés."),
    }
    ExportPassphrase "export.passphrase" {
        en: t("Passphrase"),
        fr: t("Phrase secrète"),
    }
    ExportPassphraseRepeat "export.passphrase.repeat" {
        en: t("Repeat the passphrase"),
        fr: t("Répétez la phrase secrète"),
    }
    ExportPassphraseShort "export.passphrase.short" {
        en: t("At least {n} characters"),
        fr: t("Au moins {n} caractères"),
    }
    ExportPassphraseWeak "export.passphrase.weak" {
        en: t("Weak: a longer passphrase is safer"),
        fr: t("Faible\u{a0}: une phrase plus longue est plus sûre"),
    }
    ExportPassphraseFair "export.passphrase.fair" {
        en: t("Fair: a few more words make it strong"),
        fr: t("Moyenne\u{a0}: quelques mots de plus la rendent solide"),
    }
    ExportPassphraseStrong "export.passphrase.strong" {
        en: t("Strong"),
        fr: t("Solide"),
    }
    ExportPassphraseMismatch "export.passphrase.mismatch" {
        en: t("The two passphrases differ."),
        fr: t("Les deux phrases secrètes diffèrent."),
    }
    ExportPassphraseLost "export.passphrase.lost" {
        en: t("Acta cannot recover a lost passphrase."),
        fr: t("Acta ne peut pas retrouver une phrase secrète perdue."),
    }
    ExportVaultIncluded "export.vault_included" {
        en: t("The vault is included, still sealed. This backup\u{2019}s passphrase opens it."),
        fr: t("Les accès sont inclus, toujours scellés. La phrase secrète de cette sauvegarde les ouvre."),
    }
    ExportVaultOpensRecovery "export.vault_opens_recovery" {
        en: t("The vault is included, still sealed: only your recovery key opens it."),
        fr: t("Les accès sont inclus, toujours scellés\u{a0}: seule votre clé de récupération les ouvre."),
    }
    ExportVaultOpensMaster "export.vault_opens_master" {
        en: t("The vault is included, still sealed: only your master password opens it."),
        fr: t("Les accès sont inclus, toujours scellés\u{a0}: seul votre mot de passe principal les ouvre."),
    }
    ExportVaultUnlockHint "export.vault_unlock_hint" {
        en: t("Unlock the vault so that this backup\u{2019}s passphrase opens it too."),
        fr: t("Déverrouillez les accès pour que la phrase secrète de cette sauvegarde les ouvre aussi."),
    }
    ExportChoose "export.choose" {
        en: t("Save backup\u{2026}"),
        fr: t("Enregistrer la sauvegarde\u{2026}"),
    }
    ExportDone "export.done" {
        en: p("Backed up {n} project to {file}.", "Backed up {n} projects to {file}."),
        fr: p("{n} projet sauvegardé dans {file}.", "{n} projets sauvegardés dans {file}."),
    }
    ExportShow "export.show" {
        en: t("Show in folder"),
        fr: t("Afficher dans le dossier"),
    }
    ExportSuggest "export.suggest" {
        en: t("Everything is on this computer only. A backup is your copy if the keychain is lost."),
        fr: t("Tout est sur cet ordinateur uniquement. Une sauvegarde est votre copie si le trousseau est perdu."),
    }
    HandoverTitle "handover.title" {
        en: t("Hand over topics"),
        fr: t("Transmettre des sujets"),
    }
    HandoverBody "handover.body" {
        en: t("Tick what your colleague takes over. The file is a copy, opened in their Acta with Import; nothing changes here. The vault, working folders and trash are left out."),
        fr: t("Cochez ce que votre collègue reprend. Le fichier est une copie, à ouvrir dans son Acta avec Importer\u{202f}; rien ne change ici. Les accès, les dossiers de travail et la corbeille n\u{2019}en font pas partie."),
    }
    HandoverCount "handover.count" {
        en: p("{n} topic selected", "{n} topics selected"),
        fr: p("{n} sujet sélectionné", "{n} sujets sélectionnés"),
    }
    HandoverCountEpics "handover.count.epics" {
        en: p("{n} epic selected", "{n} epics selected"),
        fr: p("{n} epic sélectionné", "{n} epics sélectionnés"),
    }
    HandoverWholeOne "handover.whole.one" {
        en: t("{count}, with {epic} as a whole: its own notes, questions, knowledge and files too"),
        fr: t("{count}, avec {epic} en entier\u{a0}: ses propres notes, questions, connaissances et fichiers aussi"),
    }
    HandoverWholeMany "handover.whole.many" {
        en: t("{count}, with {n} epics as a whole: their own notes, questions, knowledge and files too"),
        fr: t("{count}, avec {n} epics en entier\u{a0}: leurs propres notes, questions, connaissances et fichiers aussi"),
    }
    HandoverEmpty "handover.empty" {
        en: t("This project has no topic to hand over."),
        fr: t("Ce projet n\u{2019}a aucun sujet à transmettre."),
    }
    HandoverApart "handover.apart" {
        en: t("Give your colleague the passphrase separately: say it, or send it another way than the file."),
        fr: t("Donnez la phrase secrète séparément\u{a0}: dites-la, ou envoyez-la autrement que le fichier."),
    }
    HandoverChoose "handover.choose" {
        en: t("Save handover\u{2026}"),
        fr: t("Enregistrer la transmission\u{2026}"),
    }
    HandoverDone "handover.done" {
        en: p("Saved the handover of {n} topic to {file}.", "Saved the handover of {n} topics to {file}."),
        fr: p("Transmission de {n} sujet enregistrée dans {file}.", "Transmission de {n} sujets enregistrée dans {file}."),
    }
    HandoverDoneEpics "handover.done.epics" {
        en: p("Saved the handover of {n} epic to {file}.", "Saved the handover of {n} epics to {file}."),
        fr: p("Transmission de {n} epic enregistrée dans {file}.", "Transmission de {n} epics enregistrée dans {file}."),
    }
    HandoverTooLarge "handover.too_large" {
        en: t("With its files this handover would be about {size}, more than an import can read ({limit}). Untick some topics, then save again."),
        fr: t("Avec ses fichiers, cette transmission ferait environ {size}, plus qu\u{2019}un import ne peut en lire ({limit}). Décochez des sujets, puis enregistrez de nouveau."),
    }
    ImportTitle "import.title" {
        en: t("Import \"{file}\""),
        fr: t("Importer «\u{202f}{file}\u{202f}»"),
    }
    ImportMeta "import.meta" {
        en: t("Backed up {date} · format {n} · {projects}"),
        fr: t("Sauvegardé le {date} · format {n} · {projects}"),
    }
    ImportCreated "import.created" {
        en: t("Created"),
        fr: t("Créés"),
    }
    ImportUpdated "import.updated" {
        en: t("Updated"),
        fr: t("Mis à jour"),
    }
    ImportSkipped "import.skipped" {
        en: t("Skipped"),
        fr: t("Ignorés"),
    }
    ImportKindProjects "import.kind.projects" {
        en: t("Projects"),
        fr: t("Projets"),
    }
    ImportKindEpics "import.kind.epics" {
        en: t("Epics"),
        fr: t("Epics"),
    }
    ImportKindTopics "import.kind.topics" {
        en: t("Topics"),
        fr: t("Sujets"),
    }
    ImportKindEntries "import.kind.entries" {
        en: t("Entries"),
        fr: t("Entrées"),
    }
    ImportKindNotes "import.kind.notes" {
        en: t("Notes"),
        fr: t("Notes"),
    }
    ImportKindDocuments "import.kind.documents" {
        en: t("Documents"),
        fr: t("Documents"),
    }
    ImportKindMemories "import.kind.memories" {
        en: t("Memories"),
        fr: t("Mémoires"),
    }
    ImportKindVault "import.kind.vault" {
        en: t("Vault entries"),
        fr: t("Accès"),
    }
    ImportSafe "import.safe" {
        en: t("Nothing will be deleted. Skipped records are the same as Acta\u{2019}s, or older."),
        fr: t("Rien ne sera supprimé. Les éléments ignorés sont identiques à ceux d\u{2019}Acta, ou plus anciens."),
    }
    ImportRevives "import.revives" {
        en: p("{n} record comes back from the trash: the file adds to it.", "{n} records come back from the trash: the file adds to them."),
        fr: p("{n} élément revient de la corbeille\u{a0}: le fichier le complète.", "{n} éléments reviennent de la corbeille\u{a0}: le fichier les complète."),
    }
    ImportVaultNew "import.vault_new" {
        en: t("The vault comes with this backup, opened by its passphrase. You set up Windows Hello for it next."),
        fr: t("Les accès viennent avec cette sauvegarde, ouverts par sa phrase secrète. Vous configurerez ensuite Windows Hello pour eux."),
    }
    ImportVaultNewMaster "import.vault_new_master" {
        en: t("The vault comes with this backup, opened by its passphrase. Its master password is the one in use when the backup was made."),
        fr: t("Les accès viennent avec cette sauvegarde, ouverts par sa phrase secrète. Leur mot de passe principal est celui en vigueur quand elle a été faite."),
    }
    ImportVaultNewChoose "import.vault_new_choose" {
        en: t("The vault comes with this backup, opened by its passphrase. You choose a master password for it next."),
        fr: t("Les accès viennent avec cette sauvegarde, ouverts par sa phrase secrète. Vous choisissez ensuite leur mot de passe principal."),
    }
    ImportVaultNewRecovery "import.vault_new_recovery" {
        en: t("The vault comes with this backup, locked: its recovery key opens it."),
        fr: t("Les accès viennent avec cette sauvegarde, verrouillés\u{a0}: leur clé de récupération les ouvre."),
    }
    ImportVaultNewLockedMaster "import.vault_new_locked_master" {
        en: t("The vault comes with this backup, locked: the master password in use when the backup was made opens it."),
        fr: t("Les accès viennent avec cette sauvegarde, verrouillés\u{a0}: le mot de passe principal en vigueur quand elle a été faite les ouvre."),
    }
    ImportVaultSame "import.vault_same" {
        en: t("Vault entries merge with yours and open as the rest of your vault does."),
        fr: t("Les accès de la sauvegarde se fusionnent avec les vôtres et s\u{2019}ouvrent comme vos autres accès."),
    }
    ImportVaultOther "import.vault_other" {
        en: p("{n} vault entry comes from another vault. Acta re-seals it into yours with this backup\u{2019}s passphrase.", "{n} vault entries come from another vault. Acta re-seals them into yours with this backup\u{2019}s passphrase."),
        fr: p("{n} accès vient d\u{2019}un autre Acta. Acta le scelle à nouveau parmi les vôtres avec la phrase secrète de cette sauvegarde.", "{n} accès viennent d\u{2019}un autre Acta. Acta les scelle à nouveau parmi les vôtres avec la phrase secrète de cette sauvegarde."),
    }
    ImportVaultOtherUnlock "import.vault_other_unlock" {
        en: p("{n} vault entry comes from another vault. Unlock the vault after the import to re-seal it into yours with this backup\u{2019}s passphrase.", "{n} vault entries come from another vault. Unlock the vault after the import to re-seal them into yours with this backup\u{2019}s passphrase."),
        fr: p("{n} accès vient d\u{2019}un autre Acta. Déverrouillez vos accès après l\u{2019}import pour le sceller à nouveau parmi les vôtres avec la phrase secrète de cette sauvegarde.", "{n} accès viennent d\u{2019}un autre Acta. Déverrouillez vos accès après l\u{2019}import pour les sceller à nouveau parmi les vôtres avec la phrase secrète de cette sauvegarde."),
    }
    ImportVaultOtherLocked "import.vault_other_locked" {
        en: p("{n} vault entry comes from another vault. It stays locked until you give that vault\u{2019}s recovery key or master password.", "{n} vault entries come from another vault. They stay locked until you give that vault\u{2019}s recovery key or master password."),
        fr: p("{n} accès vient d\u{2019}un autre Acta. Il reste verrouillé jusqu\u{2019}à ce que vous donniez la clé de récupération ou le mot de passe principal de cet autre Acta.", "{n} accès viennent d\u{2019}un autre Acta. Ils restent verrouillés jusqu\u{2019}à ce que vous donniez la clé de récupération ou le mot de passe principal de cet autre Acta."),
    }
    ImportShowChanges "import.show_changes" {
        en: t("Show what changes"),
        fr: t("Afficher ce qui change"),
    }
    ImportConfirm "import.confirm" {
        en: t("Import"),
        fr: t("Importer"),
    }
    ImportDone "import.done" {
        en: t("Imported: {created}, {updated}. A snapshot from before the import is kept."),
        fr: t("Import terminé\u{a0}: {created}, {updated}. Un instantané d\u{2019}avant l\u{2019}import est conservé."),
    }
    ImportCountCreated "import.count.created" {
        en: t("{n} created"),
        fr: p("{n} créé", "{n} créés"),
    }
    ImportCountUpdated "import.count.updated" {
        en: t("{n} updated"),
        fr: t("{n} mis à jour"),
    }
    ImportFolders "import.folders" {
        en: p("{n} working folder was not found on this computer. Locate it from its project, epic or topic.", "{n} working folders were not found on this computer. Locate each one from its project, epic or topic."),
        fr: p("{n} dossier de travail est introuvable sur cet ordinateur. Localisez-le depuis son projet, son epic ou son sujet.", "{n} dossiers de travail sont introuvables sur cet ordinateur. Localisez chacun depuis son projet, son epic ou son sujet."),
    }
    ImportNetworkFolders "import.network_folders" {
        en: p("{n} working folder on a network path was left out. Add it again from its project, epic or topic.", "{n} working folders on a network path were left out. Add each one again from its project, epic or topic."),
        fr: p("{n} dossier de travail sur un chemin réseau a été écarté. Ajoutez-le de nouveau depuis son projet, son epic ou son sujet.", "{n} dossiers de travail sur un chemin réseau ont été écartés. Ajoutez chacun de nouveau depuis son projet, son epic ou son sujet."),
    }
    ImportFilesMissing "import.files_missing" {
        en: p("{n} file was not in the backup.", "{n} files were not in the backup."),
        fr: p("{n} fichier n\u{2019}était pas dans la sauvegarde.", "{n} fichiers n\u{2019}étaient pas dans la sauvegarde."),
    }
    ImportRecoveredManual "import.recovered_manual" {
        en: t("Commit modes come back as Manual: set them again in each folder\u{2019}s settings."),
        fr: t("Les modes de commit reviennent en Manuel\u{a0}: redéfinissez-les dans les réglages de chaque dossier."),
    }
    ImportNewer "import.newer" {
        en: t("This file was made by a newer Acta (format {n}). Update Acta, then import it."),
        fr: t("Ce fichier a été créé par une version plus récente d\u{2019}Acta (format {n}). Mettez Acta à jour, puis importez-le."),
    }
    ImportNotActa "import.not_acta" {
        en: t("This is not an Acta backup."),
        fr: t("Ce n\u{2019}est pas une sauvegarde Acta."),
    }
    ImportTooLarge "import.too_large" {
        en: t("This file is too large to import ({size}). The limit is {limit}. Back up one project at a time, then import each backup."),
        fr: t("Ce fichier est trop volumineux pour être importé ({size}). La limite est de {limit}. Sauvegardez un projet à la fois, puis importez chaque sauvegarde."),
    }
    ImportWrongPassphrase "import.wrong_passphrase" {
        en: t("Wrong passphrase."),
        fr: t("Phrase secrète incorrecte."),
    }
    ImportDamaged "import.damaged" {
        en: t("This backup is damaged or incomplete. Nothing was imported."),
        fr: t("Cette sauvegarde est endommagée ou incomplète. Rien n\u{2019}a été importé."),
    }
    ImportOpen "import.open" {
        en: t("Open"),
        fr: t("Ouvrir"),
    }
    ResetTitle "reset.title" {
        en: t("Reset Acta?"),
        fr: t("Réinitialiser Acta\u{202f}?"),
    }
    ResetBody "reset.body" {
        en: t("Erases everything in Acta. This cannot be undone."),
        fr: t("Efface tout ce que contient Acta. C\u{2019}est irréversible."),
    }
    ResetKept "reset.kept" {
        en: t("The snapshots go too. Your settings, layout and voice models stay."),
        fr: t("Les instantanés aussi. Vos réglages, votre disposition et les modèles vocaux sont conservés."),
    }
    ResetBackup "reset.backup" {
        en: t("Back up first\u{2026}"),
        fr: t("Sauvegarder d\u{2019}abord\u{2026}"),
    }
    ResetSignOut "reset.sign_out" {
        en: t("Also sign out of the chat and browser"),
        fr: t("Me déconnecter aussi du chat et du navigateur"),
    }
    ResetVoiceModels "reset.voice_models" {
        en: t("Also delete the voice models"),
        fr: t("Supprimer aussi les modèles vocaux"),
    }
    ResetType "reset.type" {
        en: t("Type {word} to confirm"),
        fr: t("Tapez {word} pour confirmer"),
    }
    ResetWord "reset.word" {
        en: t("reset"),
        fr: t("réinitialiser"),
    }
    ResetConfirm "reset.confirm" {
        en: t("Reset Acta"),
        fr: t("Réinitialiser Acta"),
    }
    ResetAnyway "reset.anyway" {
        en: t("Reset anyway"),
        fr: t("Réinitialiser quand même"),
    }
    ResetUnreachable "reset.unreachable" {
        en: p("{n} folder could not be reached; it keeps Acta\u{2019}s settings for Claude Code.", "{n} folders could not be reached; they keep Acta\u{2019}s settings for Claude Code."),
        fr: p("{n} dossier est injoignable\u{202f}; il garde les réglages d\u{2019}Acta pour Claude Code.", "{n} dossiers sont injoignables\u{202f}; ils gardent les réglages d\u{2019}Acta pour Claude Code."),
    }
    ResetFailed "reset.failed" {
        en: t("Acta could not reset: a Claude Code session still uses its data. Close Claude Code, then reset again."),
        fr: t("Acta n\u{2019}a pas pu se réinitialiser\u{a0}: une session Claude Code utilise encore ses données. Fermez Claude Code, puis recommencez."),
    }
    TrashHint "trash.hint" {
        en: t("Deleted things stay here for 30 days."),
        fr: t("Les éléments supprimés restent ici 30 jours."),
    }
    TrashBy "trash.by" {
        en: t("by {author}"),
        fr: t("par {author}"),
    }
    TrashProjectContent "trash.project_content" {
        en: t("{topics}, {notes}"),
        fr: t("{topics}, {notes}"),
    }
    TrashRestoredItem "trash.restored" {
        en: t("Item restored."),
        fr: t("Élément restauré."),
    }
    TrashDays "trash.days" {
        en: p("{n} day left", "{n} days left"),
        fr: p("{n} jour restant", "{n} jours restants"),
    }
    TrashEmpty "trash.empty" {
        en: t("Trash is empty."),
        fr: t("La corbeille est vide."),
    }
    TrashMergedInto "trash.merged_into" {
        en: t("Merged into {name}"),
        fr: t("Fusionné avec : {name}"),
    }
    TrashKeptNamed "trash.kept_named" {
        en: p("Kept: still named in {n} place", "Kept: still named in {n} places"),
        fr: p("Conservé : encore cité à {n} endroit", "Conservé : encore cité à {n} endroits"),
    }
    TrashSelected "trash.selected" {
        en: t("{n} selected"),
        fr: p("{n} sélectionné", "{n} sélectionnés"),
    }
    TrashDeleteSelected "trash.delete_selected" {
        en: t("Delete permanently\u{2026}"),
        fr: t("Supprimer définitivement\u{2026}"),
    }
    TrashEmptyAll "trash.empty_all" {
        en: t("Empty trash\u{2026}"),
        fr: t("Vider la corbeille\u{2026}"),
    }
    TrashRestoredN "trash.restored_n" {
        en: p("{n} item restored.", "{n} items restored."),
        fr: p("{n} élément restauré.", "{n} éléments restaurés."),
    }
    TrashConfirmTitle "trash.confirm_title" {
        en: p("Delete {n} item permanently?", "Delete {n} items permanently?"),
        fr: p("Supprimer définitivement {n} élément\u{202f}?", "Supprimer définitivement {n} éléments\u{202f}?"),
    }
    TrashConfirmEmptyTitle "trash.confirm_empty_title" {
        en: t("Empty the trash?"),
        fr: t("Vider la corbeille\u{202f}?"),
    }
    TrashConfirmBody "trash.confirm_body" {
        en: t("They are removed from Acta\u{2019}s database now and cannot be restored. Snapshots made before now still hold them until they are replaced."),
        fr: t("Ils sont retirés dès maintenant de la base de données d\u{2019}Acta et ne pourront pas être restaurés. Les sauvegardes déjà faites les gardent jusqu\u{2019}à leur remplacement."),
    }
    TrashConfirmProject "trash.confirm_project" {
        en: p("{n} project with {content}", "{n} projects with {content}"),
        fr: p("{n} projet avec {content}", "{n} projets avec {content}"),
    }
    TrashConfirmDelete "trash.confirm_delete" {
        en: t("Delete permanently"),
        fr: t("Supprimer définitivement"),
    }
    TrashDeleteFailed "trash.delete_failed" {
        en: t("Could not delete. The database is busy; try again."),
        fr: t("Suppression impossible. La base de données est occupée\u{202f}; réessayez."),
    }
    TrashKeptTip "trash.kept_tip" {
        en: t("Still named in Acta, so it cannot be deleted."),
        fr: t("Encore cité dans Acta\u{a0}: il ne peut pas être supprimé."),
    }
    TrashKeptLive "trash.kept_live" {
        en: t("Kept: holds live records"),
        fr: t("Conservé\u{a0}: contient des éléments actifs"),
    }
    TrashConfirmSeparate "trash.confirm_separate" {
        en: p("This includes {n} record deleted separately.", "This includes {n} records deleted separately."),
        fr: p("Cela comprend {n} élément supprimé séparément.", "Cela comprend {n} éléments supprimés séparément."),
    }
    TrashKeptLiveTip "trash.kept_live_tip" {
        en: t("Restore it: it holds records that are not in the trash."),
        fr: t("À restaurer\u{a0}: il contient des éléments qui ne sont pas dans la corbeille."),
    }
    TrashParentFirst "trash.parent_first" {
        en: t("Restore {what} first"),
        fr: t("Restaurez d\u{2019}abord {what}"),
    }
    TrashNotRestored "trash.not_restored" {
        en: p("{n} item not restored: what holds it is still in the trash.", "{n} items not restored: what holds them is still in the trash."),
        fr: p("{n} élément non restauré\u{a0}: ce qui le contient est encore dans la corbeille.", "{n} éléments non restaurés\u{a0}: ce qui les contient est encore dans la corbeille."),
    }
    CmdTrashRestore "cmd.trash_restore" {
        en: t("Restore selected"),
        fr: t("Restaurer la sélection"),
    }
    CmdTrashDelete "cmd.trash_delete" {
        en: t("Delete selected permanently\u{2026}"),
        fr: t("Supprimer définitivement la sélection\u{2026}"),
    }
    CmdTrashEmpty "cmd.trash_empty" {
        en: t("Empty trash\u{2026}"),
        fr: t("Vider la corbeille\u{2026}"),
    }
    SnapshotDaily "snapshot.daily" {
        en: t("Daily"),
        fr: t("Quotidien"),
    }
    SnapshotWeekly "snapshot.weekly" {
        en: t("Weekly"),
        fr: t("Hebdomadaire"),
    }
    SnapshotBeforeUpdate "snapshot.before_update" {
        en: t("Before update to {version}"),
        fr: t("Avant la mise à jour vers {version}"),
    }
    SnapshotBeforeImport "snapshot.before_import" {
        en: t("Before import"),
        fr: t("Avant l\u{2019}import"),
    }
    SnapshotBeforeRestore "snapshot.before_restore" {
        en: t("Before restore"),
        fr: t("Avant la restauration"),
    }
    SnapshotConfirm "snapshot.confirm" {
        en: t("Restore and restart"),
        fr: t("Restaurer et redémarrer"),
    }
    SnapshotTitle "snapshot.title" {
        en: t("Restore from snapshot"),
        fr: t("Restaurer depuis un instantané"),
    }
    SnapshotBody "snapshot.body" {
        en: t("Acta will restart with its data as of {datetime}. Everything as it is now is saved as a snapshot first, so you can come back."),
        fr: t("Acta redémarrera avec ses données du {datetime}. La situation actuelle est d\u{2019}abord enregistrée dans un instantané\u{a0}: vous pourrez y revenir."),
    }
    SnapshotRestored "snapshot.restored" {
        en: t("Restored the snapshot from {datetime}."),
        fr: t("Instantané du {datetime} restauré."),
    }
    SnapshotMigration "snapshot.migration" {
        en: t("The update to {version} could not convert the database. Acta put back the snapshot from just before; nothing was lost."),
        fr: t("La mise à jour vers {version} n\u{2019}a pas pu convertir la base de données. Acta a restauré l\u{2019}instantané pris juste avant\u{202f}; rien n\u{2019}a été perdu."),
    }
    SnapshotSize "snapshot.size" {
        en: t("{size} MB"),
        fr: t("{size} Mo"),
    }
    KeylossTitle "keyloss.title" {
        en: t("Acta cannot open its database"),
        fr: t("Acta ne peut pas ouvrir sa base de données"),
    }
    KeylossBody "keyloss.body" {
        en: t("The database is on this computer and intact, but its key is missing from {keychain}. This usually follows a system reinstall, a new user profile or a move to another machine."),
        fr: t("La base de données est sur cet ordinateur et intacte, mais sa clé est absente {keychain}. Cela arrive généralement après une réinstallation du système, la création d\u{2019}un nouveau profil utilisateur ou un changement de machine."),
    }
    KeylossBodyM "keyloss.body.m" {
        en: t("The database is on this computer and intact, but its key file is missing from Acta\u{2019}s data folder. This usually follows a restore from a backup that left it out, a new user profile or a move to another machine."),
        fr: t("La base de données est sur cet ordinateur et intacte, mais son fichier de clé manque dans le dossier de données d\u{2019}Acta. Cela suit en général une restauration de sauvegarde qui l\u{2019}a omis, un nouveau profil utilisateur ou un changement de machine."),
    }
    KeylossBodyUnreadable "keyloss.body.unreadable" {
        en: t("Acta found its key, but the database cannot be read with it: the file may be damaged, or the key belongs to another database. This can follow a disk error or a copy of the file from another computer."),
        fr: t("Acta a trouvé sa clé, mais elle ne permet pas de lire la base de données\u{a0}: le fichier est peut-être endommagé, ou la clé appartient à une autre base. Cela peut suivre une erreur de disque ou une copie du fichier depuis un autre ordinateur."),
    }
    KeychainW "keychain.w" {
        en: t("Windows Credential Manager"),
        fr: t("du Gestionnaire d\u{2019}identification Windows"),
    }
    KeychainM "keychain.m" {
        en: t("the macOS Keychain"),
        fr: t("du trousseau macOS"),
    }
    KeychainL "keychain.l" {
        en: t("the Secret Service keyring"),
        fr: t("du service Secret Service"),
    }
    KeylossUntouched "keyloss.untouched" {
        en: t("Acta has not changed the file:"),
        fr: t("Acta n\u{2019}a pas modifié le fichier\u{a0}:"),
    }
    KeylossImport "keyloss.import" {
        en: t("Import a backup\u{2026}"),
        fr: t("Importer une sauvegarde\u{2026}"),
    }
    KeylossLimit "keyloss.limit" {
        en: t("Without the key or a backup, the content cannot be read. You can start empty; the file is kept as {file}."),
        fr: t("Sans la clé ni sauvegarde, le contenu ne peut pas être lu. Vous pouvez repartir de zéro\u{202f}; le fichier est conservé sous le nom {file}."),
    }
    KeylossStartEmpty "keyloss.start_empty" {
        en: t("Start empty"),
        fr: t("Repartir de zéro"),
    }
    OpenfailTitle "openfail.title" {
        en: t("Acta could not open its database"),
        fr: t("Acta n\u{2019}a pas pu ouvrir sa base de données"),
    }
    OpenfailBody "openfail.body" {
        en: t("Something on this computer kept Acta from reading its data. Nothing was changed. Try again; if it keeps failing, the log in the data folder says what failed."),
        fr: t("Quelque chose sur cet ordinateur empêche Acta de lire ses données. Rien n\u{2019}a été modifié. Réessayez\u{202f}; si l\u{2019}échec se répète, le journal du dossier de données indique la cause."),
    }
    OpenfailNodir "openfail.nodir" {
        en: t("Acta could not find where to keep its data on this computer."),
        fr: t("Acta ne trouve pas où conserver ses données sur cet ordinateur."),
    }
    OpenfailShowLog "openfail.show_log" {
        en: t("Show the log"),
        fr: t("Afficher le journal"),
    }
    FirstrunTitle "firstrun.title" {
        en: t("Start with a project"),
        fr: t("Commencez par un projet"),
    }
    FirstrunBody "firstrun.body" {
        en: t("A project is a folder you work on with Claude Code. Acta keeps its topics, decisions and notes."),
        fr: t("Un projet est un dossier sur lequel vous travaillez avec Claude Code. Acta en garde les sujets, les décisions et les notes."),
    }
    FirstrunChoose "firstrun.choose" {
        en: t("Choose a folder"),
        fr: t("Choisir un dossier"),
    }
    FirstrunThen "firstrun.then" {
        en: t("Then"),
        fr: t("Ensuite"),
    }
    FirstrunStep1 "firstrun.step1" {
        en: t("Connect Claude Code"),
        fr: t("Connecter Claude Code"),
    }
    FirstrunStep2 "firstrun.step2" {
        en: t("Capture a first note"),
        fr: t("Saisir une première note"),
    }
    FirstrunStep3 "firstrun.step3" {
        en: t("Open the terminal"),
        fr: t("Ouvrir le terminal"),
    }
    ShortcutsFilter "shortcuts.filter" {
        en: t("Filter shortcuts"),
        fr: t("Filtrer les raccourcis"),
    }
    ShortcutsNone "shortcuts.none" {
        en: t("No shortcut matches \"{query}\"."),
        fr: t("Aucun raccourci ne correspond à «\u{202f}{query}\u{202f}»."),
    }
    ShortcutsGroupLists "shortcuts.group.lists" {
        en: t("Lists and tree"),
        fr: t("Listes et arborescence"),
    }
    ShortcutsGroupEditors "shortcuts.group.editors" {
        en: t("Editors"),
        fr: t("Éditeurs"),
    }
    ShortcutsGroupTerminal "shortcuts.group.terminal" {
        en: t("Terminal and chat"),
        fr: t("Terminal et chat"),
    }
    ShortcutsPalette "shortcuts.palette" {
        en: t("Command palette"),
        fr: t("Palette de commandes"),
    }
    ShortcutsNextTab "shortcuts.next_tab" {
        en: t("Next tab"),
        fr: t("Onglet suivant"),
    }
    ShortcutsPreviousTab "shortcuts.previous_tab" {
        en: t("Previous tab"),
        fr: t("Onglet précédent"),
    }
    ShortcutsFocusProjects "shortcuts.focus_projects" {
        en: t("Focus Projects"),
        fr: t("Aller aux projets"),
    }
    ShortcutsFocusPage "shortcuts.focus_page" {
        en: t("Focus the page area"),
        fr: t("Aller à la zone des pages"),
    }
    ShortcutsFocusTerminal "shortcuts.focus_terminal" {
        en: t("Focus the terminal"),
        fr: t("Aller au terminal"),
    }
    ShortcutsFocusChat "shortcuts.focus_chat" {
        en: t("Focus the chat"),
        fr: t("Aller au chat"),
    }
    ShortcutsListMove "shortcuts.list.move" {
        en: t("Move the cursor"),
        fr: t("Déplacer le curseur"),
    }
    ShortcutsListEnds "shortcuts.list.ends" {
        en: t("First or last row"),
        fr: t("Première ou dernière ligne"),
    }
    ShortcutsListFold "shortcuts.list.fold" {
        en: t("Collapse or expand"),
        fr: t("Replier ou déplier"),
    }
    ShortcutsListPreview "shortcuts.list.preview" {
        en: t("Preview, focus stays in the list"),
        fr: t("Aperçu, le focus reste dans la liste"),
    }
    ShortcutsListStatus "shortcuts.list.status" {
        en: t("Set status, then 1 to 6"),
        fr: t("Changer le statut, puis 1 à 6"),
    }
    ShortcutsListReorder "shortcuts.list.reorder" {
        en: t("Move up or down"),
        fr: t("Monter ou descendre"),
    }
    ShortcutsListMenu "shortcuts.list.menu" {
        en: t("Open the menu"),
        fr: t("Ouvrir le menu"),
    }
    ShortcutsEditorSave "shortcuts.editor.save" {
        en: t("Save the editor in focus"),
        fr: t("Enregistrer l\u{2019}éditeur actif"),
    }
    ShortcutsEditorCancel "shortcuts.editor.cancel" {
        en: t("Cancel the edit"),
        fr: t("Annuler la modification"),
    }
    ViewAgentBrowser "view.agent_browser" {
        en: t("Agent browser"),
        fr: t("Navigateur de l\u{2019}agent"),
    }
    BrowserAddress "browser.address" {
        en: t("Address"),
        fr: t("Adresse"),
    }
    BrowserIdleTitle "browser.idle.title" {
        en: t("Claude Code\u{2019}s browser"),
        fr: t("Le navigateur de Claude Code"),
    }
    BrowserIdleBody "browser.idle.body" {
        en: t("Claude Code opens pages here: your dev server, or sites you signed into here. It never opens claude.ai and never types passwords."),
        fr: t("Claude Code ouvre ses pages ici\u{a0}: votre serveur de développement, ou les sites auxquels vous vous êtes connecté ici. Il n\u{2019}ouvre jamais claude.ai et ne saisit jamais de mot de passe."),
    }
    BrowserStarting "browser.starting" {
        en: t("Starting the browser\u{2026}"),
        fr: t("Démarrage du navigateur\u{2026}"),
    }
    BrowserHidden "browser.hidden" {
        en: t("The browser is hidden while this is open."),
        fr: t("Le navigateur est masqué tant que ceci est ouvert."),
    }
    BrowserStop "browser.stop" {
        en: t("Stop Claude Code"),
        fr: t("Arrêter Claude Code"),
    }
    BrowserResume "browser.resume" {
        en: t("Resume"),
        fr: t("Reprendre"),
    }
    BrowserStopped "browser.stopped" {
        en: t("Stopped. Claude Code is told to ask you before it continues."),
        fr: t("Arrêté. Claude Code doit vous demander avant de continuer."),
    }
    BrowserHandoff "browser.handoff" {
        en: t("Claude Code asks you: {message}"),
        fr: t("Claude Code vous demande\u{a0}: {message}"),
    }
    BrowserDone "browser.done" {
        en: t("Done"),
        fr: t("Terminé"),
    }
    BrowserDriver "browser.driver" {
        en: t("driven by {session}"),
        fr: t("piloté par {session}"),
    }
    BrowserDriverUnnamed "browser.driver.unnamed" {
        en: t("driven by Claude Code"),
        fr: t("piloté par Claude Code"),
    }
    BrowserActOpened "browser.act.opened" {
        en: t("Claude Code opened {target}"),
        fr: t("Claude Code a ouvert {target}"),
    }
    BrowserActReloaded "browser.act.reloaded" {
        en: t("Claude Code reloaded the page"),
        fr: t("Claude Code a rechargé la page"),
    }
    BrowserActBack "browser.act.back" {
        en: t("Claude Code went back"),
        fr: t("Claude Code est revenu en arrière"),
    }
    BrowserActForward "browser.act.forward" {
        en: t("Claude Code went forward"),
        fr: t("Claude Code est allé en avant"),
    }
    BrowserActClicked "browser.act.clicked" {
        en: t("Claude Code clicked {target}"),
        fr: t("Claude Code a cliqué sur {target}"),
    }
    BrowserActTyped "browser.act.typed" {
        en: t("Claude Code typed into {target}"),
        fr: t("Claude Code a saisi du texte dans {target}"),
    }
    BrowserActScreenshot "browser.act.screenshot" {
        en: t("Claude Code took a screenshot"),
        fr: t("Claude Code a pris une capture d\u{2019}écran"),
    }
    BrowserActWaiting "browser.act.waiting" {
        en: t("Claude Code is waiting for you"),
        fr: t("Claude Code vous attend"),
    }
    BrowserClear "browser.clear" {
        en: t("Clear browser data\u{2026}"),
        fr: t("Effacer les données du navigateur\u{2026}"),
    }
    BrowserClearTitle "browser.clear.title" {
        en: t("Clear the browser\u{2019}s data?"),
        fr: t("Effacer les données du navigateur\u{202f}?"),
    }
    BrowserClearBody "browser.clear.body" {
        en: t("This deletes the cookies and site data of Acta\u{2019}s browser from this computer: you are signed out of every site you signed into there."),
        fr: t("Cela supprime de cet ordinateur les cookies et les données de site du navigateur d\u{2019}Acta\u{a0}: vous êtes déconnecté de tous les sites auxquels vous vous y étiez connecté."),
    }
    BrowserClearConfirm "browser.clear.confirm" {
        en: t("Clear data"),
        fr: t("Effacer les données"),
    }
    BrowserClearFailed "browser.clear_failed" {
        en: t("The browser data could not be deleted. Close what may use it and try again."),
        fr: t("Les données du navigateur n\u{2019}ont pas pu être supprimées. Fermez ce qui peut les utiliser et réessayez."),
    }
    BrowserRefusedTitle "browser.refused.title" {
        en: t("Acta did not start its browser"),
        fr: t("Acta n\u{2019}a pas démarré son navigateur"),
    }
    BrowserRefusedBody "browser.refused.body" {
        en: t("A debugging port or another WebView2 override is configured for Acta (a WebView2 policy, an environment variable or a DevToolsActivePort file). It could let another program control or read the browser. Remove it, then try again."),
        fr: t("Un port de débogage ou un autre réglage WebView2 est configuré pour Acta (une stratégie WebView2, une variable d\u{2019}environnement ou un fichier DevToolsActivePort). Il pourrait permettre à un autre programme de piloter ou de lire le navigateur. Supprimez-le, puis réessayez."),
    }
    BrowserRuntimeTitle "browser.runtime.title" {
        en: t("The agent browser needs WebView2"),
        fr: t("Le navigateur de l\u{2019}agent a besoin de WebView2"),
    }
    BrowserRuntimeBody "browser.runtime.body" {
        en: t("WebView2 is not installed, so the browser cannot start. Everything else works."),
        fr: t("WebView2 n\u{2019}est pas installé\u{a0}: le navigateur ne peut pas démarrer. Tout le reste fonctionne."),
    }
    BrowserRuntimeOldTitle "browser.runtime_old.title" {
        en: t("The agent browser needs a newer WebView2"),
        fr: t("Le navigateur de l\u{2019}agent a besoin d\u{2019}un WebView2 plus récent"),
    }
    BrowserRuntimeOldBody "browser.runtime_old.body" {
        en: t("This version of WebView2 cannot be told not to save passwords, so the browser does not start. Update WebView2, then restart Acta. Everything else works."),
        fr: t("Cette version de WebView2 ne permet pas d\u{2019}empêcher l\u{2019}enregistrement des mots de passe\u{a0}: le navigateur ne démarre pas. Mettez WebView2 à jour, puis redémarrez Acta. Tout le reste fonctionne."),
    }
    BrowserFailedTitle "browser.failed.title" {
        en: t("The browser could not be started"),
        fr: t("Le navigateur n\u{2019}a pas pu être démarré"),
    }
    BrowserPipeTaken "browser.pipe.taken" {
        en: t("Claude Code cannot reach this browser: another copy of Acta, or another program, already serves it. Close it and restart Acta."),
        fr: t("Claude Code ne peut pas joindre ce navigateur\u{a0}: une autre copie d\u{2019}Acta, ou un autre programme, le sert déjà. Fermez-le et redémarrez Acta."),
    }
    BrowserPipeFailed "browser.pipe.failed" {
        en: t("Claude Code cannot reach this browser. Restart Acta; the log says why."),
        fr: t("Claude Code ne peut pas joindre ce navigateur. Redémarrez Acta\u{202f}; le journal indique pourquoi."),
    }
    BrowserDevtools "browser.devtools" {
        en: t("Open developer tools"),
        fr: t("Ouvrir les outils de développement"),
    }
    CmdBrowserDevtools "cmd.browser_devtools" {
        en: t("Agent browser: Open developer tools"),
        fr: t("Navigateur de l\u{2019}agent\u{a0}: ouvrir les outils de développement"),
    }
    ToolOwner "tool.owner" {
        en: t("{level} {id} {title}"),
        fr: t("{level} {id} {title}"),
    }
    ToolClaudeN "tool.claude_n" {
        en: t("Claude {n}"),
        fr: t("Claude {n}"),
    }
    ToolChatN "tool.chat_n" {
        en: t("Chat {n}"),
        fr: t("Chat {n}"),
    }
    ToolBrowserN "tool.browser_n" {
        en: t("Browser {n}"),
        fr: t("Navigateur {n}"),
    }
    ToolBrowserFor "tool.browser_for" {
        en: t("Browser for Claude {n}"),
        fr: t("Navigateur de Claude {n}"),
    }
    ToolDrivenBy "tool.driven_by" {
        en: t("driven by Claude {n}"),
        fr: t("piloté par Claude {n}"),
    }
    ToolClaudeStart "tool.claude_start" {
        en: t("Start Claude Code here"),
        fr: t("Démarrer Claude Code ici"),
    }
    ToolClaudeNew "tool.claude_new" {
        en: t("New Claude Code session here"),
        fr: t("Nouvelle session Claude Code ici"),
    }
    ToolClaudeNone "tool.claude_none" {
        en: t("No Claude Code on this {level_lower}"),
        fr: p_by("level_lower", "Pas de Claude Code sur ce {level_lower}", "Pas de Claude Code sur cet {level_lower}"),
    }
    ToolClaudeNoneBody "tool.claude_none_body" {
        en: t("Starts in {folder} with what this {level_lower} knows."),
        fr: t("Démarre dans {folder} avec ce que sait ce {level_lower}."),
    }
    ToolNoOwner "tool.no_owner" {
        en: t("Claude Code belongs to a project, an epic or a topic. Open one to start it or see its sessions."),
        fr: t("Claude Code appartient à un projet, un epic ou un sujet. Ouvrez-en un pour le démarrer ou voir ses sessions."),
    }
    ToolChatNew "tool.chat_new" {
        en: t("New chat here"),
        fr: t("Nouveau chat ici"),
    }
    ToolBrowserNew "tool.browser_new" {
        en: t("New browser here"),
        fr: t("Nouveau navigateur ici"),
    }
    ToolRestartIn "tool.restart_in" {
        en: t("Restart in {folder}"),
        fr: t("Redémarrer dans {folder}"),
    }
    ToolLimit "tool.limit" {
        en: t("{n} is the most on one page."),
        fr: t("{n} au maximum sur une même page."),
    }
    ToolFree "tool.free" {
        en: t("Claude Code (no project)"),
        fr: t("Claude Code (sans projet)"),
    }
    ToolFreeContext "tool.free_context" {
        en: t("In your home folder, without Acta\u{2019}s context"),
        fr: t("Dans votre dossier personnel, sans le contexte d\u{2019}Acta"),
    }
    ToolFreeTitle "tool.free_title" {
        en: t("Claude Code without a project"),
        fr: t("Claude Code sans projet"),
    }
    ToolFreeBody "tool.free_body" {
        en: t("For work that needs no project: it starts in your home folder and knows nothing about Acta."),
        fr: t("Pour un travail sans projet\u{a0}: il démarre dans votre dossier personnel et ne sait rien d\u{2019}Acta."),
    }
    ToolFreeStart "tool.free_start" {
        en: t("Start"),
        fr: t("Démarrer"),
    }
    ToolFreeNew "tool.free_new" {
        en: t("New Claude Code (no project)"),
        fr: t("Nouveau Claude Code (sans projet)"),
    }
    CmdClaudeRestart "cmd.claude_restart" {
        en: t("Restart Claude Code"),
        fr: t("Redémarrer Claude Code"),
    }
    ChatClearAllBody "chat.clear_all_body" {
        en: t("This deletes the cookies and site data of every chat from this computer. Your conversations stay in your Claude account."),
        fr: t("Cela supprime de cet ordinateur les cookies et données de site de tous les chats. Vos conversations restent dans votre compte Claude."),
    }
    TerminalClaude "terminal.claude" {
        en: t("Claude"),
        fr: t("Claude"),
    }
    TerminalWaiting "terminal.waiting" {
        en: t("waiting for you"),
        fr: t("vous attend"),
    }
    ViewSessions "view.sessions" {
        en: t("Claude Code sessions"),
        fr: t("Sessions Claude Code"),
    }
    SessionsWorking "sessions.working" {
        en: t("{n} working"),
        fr: t("{n} au travail"),
    }
    SessionsWaiting "sessions.waiting" {
        en: p("{n} waiting for you", "{n} waiting for you"),
        fr: p("{n} vous attend", "{n} vous attendent"),
    }
    SessionsIdle "sessions.idle" {
        en: p("{n} idle", "{n} idle"),
        fr: p("{n} inactive", "{n} inactives"),
    }
    SessionsRunning "sessions.running" {
        en: p("{n} running", "{n} running"),
        fr: p("{n} en cours", "{n} en cours"),
    }
    StatusbarSessions "statusbar.sessions" {
        en: t("Claude Code: {list}"),
        fr: t("Claude Code\u{a0}: {list}"),
    }
    SessionsStateWorking "sessions.state.working" {
        en: t("Working"),
        fr: t("Au travail"),
    }
    SessionsStateWaiting "sessions.state.waiting" {
        en: t("Waiting for you"),
        fr: t("Vous attend"),
    }
    SessionsStateIdle "sessions.state.idle" {
        en: t("Idle"),
        fr: t("Inactive"),
    }
    SessionsSince "sessions.since" {
        en: t("since {time}"),
        fr: t("depuis {time}"),
    }
    SessionsLast "sessions.last" {
        en: t("last: {activity}"),
        fr: t("dernière action\u{a0}: {activity}"),
    }
    SessionsLastTool "sessions.last_tool" {
        en: t("last tool: {tool}"),
        fr: t("dernier outil\u{a0}: {tool}"),
    }
    SessionsInActa "sessions.in_acta" {
        en: t("in Acta\u{2019}s terminal"),
        fr: t("dans le terminal d\u{2019}Acta"),
    }
    SessionsOutside "sessions.outside" {
        en: t("in another terminal"),
        fr: t("dans un autre terminal"),
    }
    SessionsEmpty "sessions.empty" {
        en: t("No Claude Code session is running."),
        fr: t("Aucune session Claude Code en cours."),
    }
    SessionsShowTerminal "sessions.show_terminal" {
        en: t("Show terminal"),
        fr: t("Afficher le terminal"),
    }
    SessionsEnd "sessions.end" {
        en: t("End session"),
        fr: t("Terminer la session"),
    }
    SessionsHereWorking "sessions.here.working" {
        en: t("Claude Code is working here"),
        fr: t("Claude Code travaille ici"),
    }
    SessionsHereWaiting "sessions.here.waiting" {
        en: t("Claude Code is waiting for you here"),
        fr: t("Claude Code vous attend ici"),
    }
    SessionsHereIdle "sessions.here.idle" {
        en: t("Claude Code is open here"),
        fr: t("Claude Code est ouvert ici"),
    }
    SessionsHereMany "sessions.here.many" {
        en: p("{n} Claude Code session here", "{n} Claude Code sessions here"),
        fr: p("{n} session Claude Code ici", "{n} sessions Claude Code ici"),
    }
    SettingsResume "settings.resume" {
        en: t("Continue the last conversation of each page"),
        fr: t("Reprendre la dernière conversation de chaque page"),
    }
    SettingsFlashWaiting "settings.flash_waiting" {
        en: t("Flash Acta in the taskbar when a session waits for you"),
        fr: t("Faire clignoter Acta dans la barre des tâches quand une session vous attend"),
    }
    SettingsFlashWaitingHint "settings.flash_waiting.hint" {
        en: t("Only while Acta is in the background."),
        fr: t("Seulement quand Acta est en arrière-plan."),
    }
    CmdResumeOn "cmd.resume_on" {
        en: t("Continue the last conversation of each page"),
        fr: t("Reprendre la dernière conversation de chaque page"),
    }
    CmdResumeOff "cmd.resume_off" {
        en: t("Start a new Claude Code conversation each time"),
        fr: t("Commencer une nouvelle conversation Claude Code à chaque fois"),
    }
    CmdFlashOn "cmd.flash_on" {
        en: t("Flash Acta in the taskbar when a session waits for you"),
        fr: t("Faire clignoter Acta dans la barre des tâches quand une session vous attend"),
    }
    CmdFlashOff "cmd.flash_off" {
        en: t("Do not flash Acta when a session waits"),
        fr: t("Ne pas faire clignoter Acta quand une session attend"),
    }
    UsageFiveHour "usage.five_hour" {
        en: t("5h {percent}"),
        fr: t("5 h {percent}"),
    }
    UsageSevenDay "usage.seven_day" {
        en: t("7d {percent}"),
        fr: t("7 j {percent}"),
    }
    UsageFiveHourTip "usage.five_hour.tip" {
        en: t("5-hour limit: {percent} used"),
        fr: t("Limite sur 5 heures\u{a0}: {percent} utilisés"),
    }
    UsageSevenDayTip "usage.seven_day.tip" {
        en: t("7-day limit: {percent} used"),
        fr: t("Limite sur 7 jours\u{a0}: {percent} utilisés"),
    }
    UsageResetsAt "usage.resets_at" {
        en: t("resets at {time}"),
        fr: t("réinitialisée à {time}"),
    }
    UsageResetsOn "usage.resets_on" {
        en: t("resets {day} {time}"),
        fr: t("réinitialisée {day} à {time}"),
    }
    UsageStale "usage.stale" {
        en: t("This window has reset since Claude Code last reported it."),
        fr: t("Cette fenêtre a été réinitialisée depuis le dernier relevé de Claude Code."),
    }
    UsageNoDataTip "usage.no_data.tip" {
        en: t("Claude Code reports your plan\u{2019}s limits after the first answer of a session (Pro, Max and Ultra plans), through Acta\u{2019}s status line."),
        fr: t("Claude Code signale les limites de votre forfait après la première réponse d\u{2019}une session (forfaits Pro, Max et Ultra), par la ligne d\u{2019}état d\u{2019}Acta."),
    }
    SettingsUsage "settings.usage" {
        en: t("Show plan usage in the status bar"),
        fr: t("Afficher l\u{2019}utilisation du forfait dans la barre d\u{2019}état"),
    }
    CmdUsageOn "cmd.usage_on" {
        en: t("Show plan usage in the status bar"),
        fr: t("Afficher l\u{2019}utilisation du forfait dans la barre d\u{2019}état"),
    }
    CmdUsageOff "cmd.usage_off" {
        en: t("Hide plan usage"),
        fr: t("Masquer l\u{2019}utilisation du forfait"),
    }
    SettingsSetupTitle "settings.setup.title" {
        en: t("Set up Claude Code?"),
        fr: t("Configurer Claude Code\u{202f}?"),
    }
    SettingsSetupBody "settings.setup.body" {
        en: t("Acta adds its plugin, its status line and permission rules to ~/.claude/settings.json: three let Claude Code use Acta, its browser and its vault without asking, the others stop it reading or editing Acta\u{2019}s own data files. Your own status line still shows first."),
        fr: t("Acta ajoute son plugin, sa ligne d\u{2019}état et des règles d\u{2019}autorisation à ~/.claude/settings.json\u{a0}: trois permettent à Claude Code d\u{2019}utiliser Acta, son navigateur et ses accès sans demander, les autres l\u{2019}empêchent de lire ou de modifier les fichiers de données d\u{2019}Acta. Votre propre ligne d\u{2019}état reste affichée en premier."),
    }
    SettingsSetupFolders "settings.setup.folders" {
        en: p("It also turns Claude Code\u{2019}s own memory off in {n} folder of {project}.", "It also turns Claude Code\u{2019}s own memory off in {n} folders of {project}."),
        fr: p("Il désactive aussi la mémoire propre à Claude Code dans {n} dossier de {project}.", "Il désactive aussi la mémoire propre à Claude Code dans {n} dossiers de {project}."),
    }
    SettingsSetupConfirm "settings.setup.confirm" {
        en: t("Set up"),
        fr: t("Configurer"),
    }
    SettingsPluginHint "settings.plugin.hint" {
        en: t("Sessions started in Acta\u{2019}s terminal always load Acta\u{2019}s plugin. To stop that, set \"acta@inline\": false under enabledPlugins."),
        fr: t("Les sessions lancées dans le terminal d\u{2019}Acta chargent toujours le plugin d\u{2019}Acta. Pour l\u{2019}éviter, mettez \"acta@inline\": false sous enabledPlugins."),
    }
    MdAlertNote "md.alert.note" {
        en: t("Note"),
        fr: t("Remarque"),
    }
    MdAlertTip "md.alert.tip" {
        en: t("Tip"),
        fr: t("Conseil"),
    }
    MdAlertImportant "md.alert.important" {
        en: t("Important"),
        fr: t("Important"),
    }
    MdAlertWarning "md.alert.warning" {
        en: t("Warning"),
        fr: t("Attention"),
    }
    MdAlertCaution "md.alert.caution" {
        en: t("Caution"),
        fr: t("Prudence"),
    }
    MdCopyCode "md.copy_code" {
        en: t("Copy code"),
        fr: t("Copier le code"),
    }
    MdLinkMismatch "md.link_mismatch" {
        en: t("This link goes to {host}, not to the address it shows."),
        fr: t("Ce lien mène à {host}, pas à l\u{2019}adresse qu\u{2019}il affiche."),
    }
    MdLinkOpenHost "md.link_open_host" {
        en: t("Open {host}"),
        fr: t("Ouvrir {host}"),
    }
    MdImage "md.image" {
        en: t("Image"),
        fr: t("Image"),
    }
    MdImageBlocked "md.image_blocked" {
        en: t("Not shown: only files attached in Acta are displayed."),
        fr: t("Non affichée\u{a0}: seuls les fichiers joints dans Acta sont affichés."),
    }
    MdLinkBlocked "md.link_blocked" {
        en: t("Not opened: Acta opens only web and e-mail links."),
        fr: t("Non ouvert\u{a0}: Acta n\u{2019}ouvre que les liens web et e-mail."),
    }
    MdLinkPlaceholder "md.link_placeholder" {
        en: t("Paste or type a link"),
        fr: t("Collez ou saisissez un lien"),
    }
    MdLinkText "md.link_text" {
        en: t("Text"),
        fr: t("Texte"),
    }
    MdLinkOpen "md.link_open" {
        en: t("Open"),
        fr: t("Ouvrir"),
    }
    MdLinkRemove "md.link_remove" {
        en: t("Remove link"),
        fr: t("Retirer le lien"),
    }
    MdLinkInvalid "md.link_invalid" {
        en: t("Only web and e-mail links open from Acta."),
        fr: t("Seuls les liens web et e-mail s\u{2019}ouvrent depuis Acta."),
    }
    MdPasteImagesDropped "md.paste_images_dropped" {
        en: t("Images in the pasted text were left out. Paste or drop them as files."),
        fr: t("Les images du texte collé ont été laissées de côté. Collez-les ou déposez-les comme fichiers."),
    }
    MdTurnInto "md.turn_into" {
        en: t("Turn into"),
        fr: t("Transformer en"),
    }
    MdCut "md.cut" {
        en: t("Cut"),
        fr: t("Couper"),
    }
    MdCopy "md.copy" {
        en: t("Copy"),
        fr: t("Copier"),
    }
    MdPaste "md.paste" {
        en: t("Paste"),
        fr: t("Coller"),
    }
    SlashText "slash.text" {
        en: t("Text"),
        fr: t("Texte"),
    }
    CmdMdBold "cmd.md_bold" {
        en: t("Bold"),
        fr: t("Gras"),
    }
    CmdMdItalic "cmd.md_italic" {
        en: t("Italic"),
        fr: t("Italique"),
    }
    CmdMdCode "cmd.md_code" {
        en: t("Inline code"),
        fr: t("Code en ligne"),
    }
    CmdMdStrike "cmd.md_strike" {
        en: t("Strikethrough"),
        fr: t("Barré"),
    }
    CmdMdLink "cmd.md_link" {
        en: t("Link\u{2026}"),
        fr: t("Lien\u{2026}"),
    }
    CmdMdPastePlain "cmd.md_paste_plain" {
        en: t("Paste as plain text"),
        fr: t("Coller en texte brut"),
    }
    CmdMdSourceShow "cmd.md_source_show" {
        en: t("Show Markdown source"),
        fr: t("Afficher la source Markdown"),
    }
    CmdMdSourceHide "cmd.md_source_hide" {
        en: t("Show formatted text"),
        fr: t("Afficher le texte mis en forme"),
    }
    ViewFiles "view.files" {
        en: t("Files"),
        fr: t("Fichiers"),
    }
    ViewCommits "view.commits" {
        en: t("Commits"),
        fr: t("Commits"),
    }
    FilesOfTopic "files.of.topic" {
        en: t("Folders of topic {name}"),
        fr: t("Dossiers du sujet {name}"),
    }
    FilesOfEpic "files.of.epic" {
        en: t("Folders of epic {name}"),
        fr: t("Dossiers de l\u{2019}epic {name}"),
    }
    FilesOfProject "files.of.project" {
        en: t("Folders of project {name}"),
        fr: t("Dossiers du projet {name}"),
    }
    FilesNoPage "files.no_page" {
        en: t("Open a project, epic or topic to see its files."),
        fr: t("Ouvrez un projet, un epic ou un sujet pour voir ses fichiers."),
    }
    CommitsNoPage "commits.no_page" {
        en: t("Open a project, epic or topic to see its commits."),
        fr: t("Ouvrez un projet, un epic ou un sujet pour voir ses commits."),
    }
    FilesNoFolder "files.no_folder" {
        en: t("No working folder here."),
        fr: t("Aucun dossier de travail ici."),
    }
    FilesNotFound "files.not_found" {
        en: t("{folder} was not found on this computer."),
        fr: t("{folder} est introuvable sur cet ordinateur."),
    }
    FilesStatusModified "files.status.modified" {
        en: t("Modified"),
        fr: t("Modifié"),
    }
    FilesStatusAdded "files.status.added" {
        en: t("Added"),
        fr: t("Ajouté"),
    }
    FilesStatusUntracked "files.status.untracked" {
        en: t("Untracked"),
        fr: t("Non suivi"),
    }
    FilesStatusDeleted "files.status.deleted" {
        en: t("Deleted"),
        fr: t("Supprimé"),
    }
    FilesStatusRenamed "files.status.renamed" {
        en: t("Renamed from {path}"),
        fr: t("Renommé depuis {path}"),
    }
    FilesStatusConflict "files.status.conflict" {
        en: t("Conflict"),
        fr: t("Conflit"),
    }
    FilesShowIgnored "files.show_ignored" {
        en: t("Show ignored files"),
        fr: t("Afficher les fichiers ignorés"),
    }
    FilesChangedOnly "files.changed_only" {
        en: t("Show changed files only"),
        fr: t("Afficher seulement les fichiers modifiés"),
    }
    FilesNoChanges "files.no_changes" {
        en: t("No changes in {folder}."),
        fr: t("Aucune modification dans {folder}."),
    }
    FilesLoading "files.loading" {
        en: t("Loading\u{2026}"),
        fr: t("Chargement\u{2026}"),
    }
    FilesEmptyFolder "files.empty_folder" {
        en: t("Empty"),
        fr: t("Vide"),
    }
    FilesReadFailed "files.read_failed" {
        en: t("Could not read this folder."),
        fr: t("Impossible de lire ce dossier."),
    }
    FilesRefresh "files.refresh" {
        en: t("Refresh"),
        fr: t("Actualiser"),
    }
    FilesCollapseAll "files.collapse_all" {
        en: t("Collapse all"),
        fr: t("Tout replier"),
    }
    FilesFilterPlaceholder "files.filter_placeholder" {
        en: t("Filter by name"),
        fr: t("Filtrer par nom"),
    }
    FilesMatchesMore "files.matches_more" {
        en: t("{shown} of {n} matches. Keep typing to narrow."),
        fr: t("{shown} résultats sur {n}. Continuez à taper pour affiner."),
    }
    FilesNoMatch "files.no_match" {
        en: t("No file matches “{query}”."),
        fr: t("Aucun fichier ne correspond à \u{ab}\u{a0}{query}\u{a0}\u{bb}."),
    }
    FilesSearchCapped "files.search_capped" {
        en: t("Searched the first 100,000 files."),
        fr: t("Recherche limitée aux 100\u{202f}000 premiers fichiers."),
    }
    FilesOpenDefault "files.open_default" {
        en: t("Open in default app"),
        fr: t("Ouvrir avec l\u{2019}application par défaut"),
    }
    FilesNoRun "files.no_run" {
        en: t("Acta does not run programs."),
        fr: t("Acta n\u{2019}exécute pas de programmes."),
    }
    FilesCopyRelative "files.copy_relative" {
        en: t("Copy relative path"),
        fr: t("Copier le chemin relatif"),
    }
    FilesMention "files.mention" {
        en: t("Mention in Claude Code"),
        fr: t("Mentionner dans Claude Code"),
    }
    FilesShowChanges "files.show_changes" {
        en: t("Show changes"),
        fr: t("Afficher les modifications"),
    }
    FilesHistory "files.history" {
        en: t("Show file history"),
        fr: t("Afficher l\u{2019}historique du fichier"),
    }
    FilesFolderHistory "files.folder_history" {
        en: t("Show folder history"),
        fr: t("Afficher l\u{2019}historique du dossier"),
    }
    FilesReveal "files.reveal" {
        en: t("Reveal in Files"),
        fr: t("Afficher dans la vue Fichiers"),
    }
    FoldersBrowseFiles "folders.browse_files" {
        en: t("Browse files"),
        fr: t("Parcourir les fichiers"),
    }
    FoldersShowCommits "folders.show_commits" {
        en: t("Show commits"),
        fr: t("Afficher les commits"),
    }
    MentionTimeout "mention.timeout" {
        en: t("Claude Code was not ready in time. The mention is copied."),
        fr: t("Claude Code n\u{2019}était pas prêt à temps. La mention est copiée."),
    }
    ViewerLines "viewer.lines" {
        en: p("{n} line", "{n} lines"),
        fr: p("{n} ligne", "{n} lignes"),
    }
    ViewerBinary "viewer.binary" {
        en: t("This file is not text Acta can show."),
        fr: t("Ce fichier n\u{2019}est pas du texte qu\u{2019}Acta peut afficher."),
    }
    ViewerNotUtf8 "viewer.not_utf8" {
        en: t("This file is not UTF-8 text."),
        fr: t("Ce fichier n\u{2019}est pas du texte UTF-8."),
    }
    ViewerTooLarge "viewer.too_large" {
        en: t("{size} is too large to show here."),
        fr: t("Trop volumineux pour être affiché ici\u{a0}: {size}."),
    }
    ViewerGone "viewer.gone" {
        en: t("This file was deleted or moved."),
        fr: t("Ce fichier a été supprimé ou déplacé."),
    }
    ViewerReadFailed "viewer.read_failed" {
        en: t("Could not read {name}. {reason}"),
        fr: t("Impossible de lire {name}. {reason}"),
    }
    ViewerRendered "viewer.rendered" {
        en: t("Rendered"),
        fr: t("Rendu"),
    }
    ViewerSource "viewer.source" {
        en: t("Source"),
        fr: t("Source"),
    }
    ViewerFind "viewer.find" {
        en: t("Find"),
        fr: t("Rechercher"),
    }
    ViewerFindNone "viewer.find_none" {
        en: t("No results"),
        fr: t("Aucun résultat"),
    }
    DiffTabUncommitted "diff.tab_uncommitted" {
        en: t("{name} \u{b7} changes"),
        fr: t("{name} \u{b7} modifications"),
    }
    DiffPrevChange "diff.prev_change" {
        en: t("Previous change"),
        fr: t("Modification précédente"),
    }
    DiffNextChange "diff.next_change" {
        en: t("Next change"),
        fr: t("Modification suivante"),
    }
    DiffOpenCurrent "diff.open_current" {
        en: t("Open current version"),
        fr: t("Ouvrir la version actuelle"),
    }
    DiffFirstParent "diff.first_parent" {
        en: t("Compared with the first parent, {hash}."),
        fr: t("Comparé au premier parent, {hash}."),
    }
    DiffBinary "diff.binary" {
        en: t("Binary file, {before} to {after}."),
        fr: t("Fichier binaire, de {before} à {after}."),
    }
    DiffBinaryOne "diff.binary_one" {
        en: t("Binary file, {size}."),
        fr: t("Fichier binaire, {size}."),
    }
    DiffBinaryShort "diff.binary_short" {
        en: t("binary"),
        fr: t("binaire"),
    }
    DiffBefore "diff.before" {
        en: t("Before"),
        fr: t("Avant"),
    }
    DiffAfter "diff.after" {
        en: t("After"),
        fr: t("Après"),
    }
    DiffNoContent "diff.no_content" {
        en: t("No changes in content."),
        fr: t("Aucune modification du contenu."),
    }
    DiffTruncated "diff.truncated" {
        en: t("Showing the first 5,000 lines of this diff."),
        fr: t("Seules les 5\u{202f}000 premières lignes de ce diff sont affichées."),
    }
    CommitsAllBranches "commits.all_branches" {
        en: t("All branches"),
        fr: t("Toutes les branches"),
    }
    CommitsCurrentBranch "commits.current_branch" {
        en: t("Current branch ({branch})"),
        fr: t("Branche courante ({branch})"),
    }
    CommitsCurrentCommit "commits.current_commit" {
        en: t("Current commit"),
        fr: t("Commit courant"),
    }
    CommitsFilterPlaceholder "commits.filter_placeholder" {
        en: t("Filter by message, author or hash"),
        fr: t("Filtrer par message, auteur ou hash"),
    }
    CommitsPathTip "commits.path_tip" {
        en: t("Only commits that change {path}"),
        fr: t("Seulement les commits qui modifient {path}"),
    }
    CommitsClearPath "commits.clear_path" {
        en: t("Clear file filter"),
        fr: t("Retirer le filtre de fichier"),
    }
    CommitsUncommitted "commits.uncommitted" {
        en: t("Uncommitted changes"),
        fr: t("Modifications non commitées"),
    }
    CommitsWithUpstream "commits.with_upstream" {
        en: t("{branch} and {upstream}"),
        fr: t("{branch} et {upstream}"),
    }
    CommitsMerge "commits.merge" {
        en: t("Merge commit"),
        fr: t("Commit de fusion"),
    }
    CommitsCommit "commits.commit" {
        en: t("Commit"),
        fr: t("Commit"),
    }
    CommitsCommittedBy "commits.committed_by" {
        en: t("Committed by {name}"),
        fr: t("Commité par {name}"),
    }
    CommitsParents "commits.parents" {
        en: t("Parents"),
        fr: t("Parents"),
    }
    CommitsFilesChanged "commits.files_changed" {
        en: p("{n} file changed", "{n} files changed"),
        fr: p("{n} fichier modifié", "{n} fichiers modifiés"),
    }
    CommitsCopyHash "commits.copy_hash" {
        en: t("Copy hash"),
        fr: t("Copier le hash"),
    }
    CommitsCopySubject "commits.copy_subject" {
        en: t("Copy subject"),
        fr: t("Copier le titre"),
    }
    CommitsOnlyBranch "commits.only_branch" {
        en: t("Show only this branch"),
        fr: t("Afficher seulement cette branche"),
    }
    CommitsLoading "commits.loading" {
        en: t("Loading commits\u{2026}"),
        fr: t("Chargement des commits\u{2026}"),
    }
    CommitsMoreFailed "commits.more_failed" {
        en: t("Could not load more commits."),
        fr: t("Impossible de charger plus de commits."),
    }
    CommitsCapped "commits.capped" {
        en: t("Showing the first 100,000 commits. Filter by branch or file to see older ones."),
        fr: t("Seuls les 100\u{202f}000 premiers commits sont affichés. Filtrez par branche ou par fichier pour voir les plus anciens."),
    }
    CommitsNoMatch "commits.no_match" {
        en: t("No commits match."),
        fr: t("Aucun commit ne correspond."),
    }
    CommitsClearFilters "commits.clear_filters" {
        en: t("Clear filters"),
        fr: t("Retirer les filtres"),
    }
    CommitsNotRepo "commits.not_repo" {
        en: t("{folder} is not a git repository."),
        fr: t("{folder} n\u{2019}est pas un dépôt git."),
    }
    CommitsEmpty "commits.empty" {
        en: t("No commits yet."),
        fr: t("Aucun commit pour l\u{2019}instant."),
    }
    CommitsTimedOut "commits.timed_out" {
        en: t("Git took longer than {seconds} s to read the history."),
        fr: t("Git a mis plus de {seconds}\u{a0}s à lire l\u{2019}historique."),
    }
    CommitsFailed "commits.failed" {
        en: t("Could not read the history. {message}"),
        fr: t("Impossible de lire l\u{2019}historique. {message}"),
    }
    CmdGoToFile "cmd.go_to_file" {
        en: t("Go to file\u{2026}"),
        fr: t("Aller au fichier\u{2026}"),
    }
    CmdFilesFolder "cmd.files_folder" {
        en: t("Show files of folder\u{2026}"),
        fr: t("Afficher les fichiers du dossier\u{2026}"),
    }
    CmdCommitsFolder "cmd.commits_folder" {
        en: t("Show commits of folder\u{2026}"),
        fr: t("Afficher les commits du dossier\u{2026}"),
    }
    CmdFilesIgnoredHide "cmd.files_ignored_hide" {
        en: t("Hide ignored files"),
        fr: t("Masquer les fichiers ignorés"),
    }
    CmdFilesAll "cmd.files_all" {
        en: t("Show all files"),
        fr: t("Afficher tous les fichiers"),
    }
    CmdFilesCollapse "cmd.files_collapse" {
        en: t("Collapse all folders"),
        fr: t("Replier tous les dossiers"),
    }
    CmdFilesRefresh "cmd.files_refresh" {
        en: t("Refresh files"),
        fr: t("Actualiser les fichiers"),
    }
    CmdCommitsBranch "cmd.commits_branch" {
        en: t("Filter commits by branch\u{2026}"),
        fr: t("Filtrer les commits par branche\u{2026}"),
    }
    CmdCommitsAll "cmd.commits_all" {
        en: t("Show all branches"),
        fr: t("Afficher toutes les branches"),
    }
    CmdCommitsHead "cmd.commits_head" {
        en: t("Go to current commit"),
        fr: t("Aller au commit courant"),
    }
    CmdCommitsCopyHash "cmd.commits_copy_hash" {
        en: t("Copy commit hash"),
        fr: t("Copier le hash du commit"),
    }
    CmdViewerFind "cmd.viewer_find" {
        en: t("Find in file"),
        fr: t("Rechercher dans le fichier"),
    }
    CmdViewerSource "cmd.viewer_source" {
        en: t("Show source"),
        fr: t("Afficher la source"),
    }
    CmdViewerRendered "cmd.viewer_rendered" {
        en: t("Show rendered"),
        fr: t("Afficher le rendu"),
    }
    CmdDiffNextFile "cmd.diff_next_file" {
        en: t("Next changed file"),
        fr: t("Fichier modifié suivant"),
    }
    CmdDiffPrevFile "cmd.diff_prev_file" {
        en: t("Previous changed file"),
        fr: t("Fichier modifié précédent"),
    }
    FilesLinkOutside "files.link_outside" {
        en: t("Link to outside the folder."),
        fr: t("Lien vers l\u{2019}extérieur du dossier."),
    }
    DiffNotDownloaded "diff.not_downloaded" {
        en: t("Not downloaded in this clone."),
        fr: t("Non téléchargé dans ce clone."),
    }
    FoldersOpenVscode "folders.open_vscode" {
        en: t("Open in VS Code"),
        fr: t("Ouvrir dans VS Code"),
    }
    FoldersVscodeFailed "folders.vscode_failed" {
        en: t("VS Code could not be started."),
        fr: t("VS Code n\u{2019}a pas pu être lancé."),
    }
    ViewerIndexing "viewer.indexing" {
        en: p("Indexing\u{2026} {n} line so far", "Indexing\u{2026} {n} lines so far"),
        fr: p("Indexation\u{2026} {n} ligne pour l\u{2019}instant", "Indexation\u{2026} {n} lignes pour l\u{2019}instant"),
    }
    ViewerLineCut "viewer.line_cut" {
        en: t("Line cut"),
        fr: t("Ligne coupée"),
    }
    ViewerGoToLine "viewer.go_to_line" {
        en: t("Go to line"),
        fr: t("Aller à la ligne"),
    }
    ViewerCopyTooLarge "viewer.copy_too_large" {
        en: t("This file is too large to copy ({size})."),
        fr: t("Ce fichier est trop volumineux pour être copié ({size})."),
    }
    ViewerLargeMarkdown "viewer.large_markdown" {
        en: t("A large Markdown file: shown as source."),
        fr: t("Un gros fichier Markdown\u{a0}: affiché en source."),
    }
    ViewerShowRendered "viewer.show_rendered" {
        en: t("Show rendered (may be slow)"),
        fr: t("Afficher le rendu (peut être lent)"),
    }
    ViewerImageFailed "viewer.image_failed" {
        en: t("This image could not be decoded."),
        fr: t("Cette image n\u{2019}a pas pu être décodée."),
    }
    DiffOpenFile "diff.open_file" {
        en: t("Open the file"),
        fr: t("Ouvrir le fichier"),
    }
    TranscriptSection "transcript.section" {
        en: t("Transcripts"),
        fr: t("Transcriptions"),
    }
    CountTranscripts "count.transcripts" {
        en: p("{n} transcript", "{n} transcripts"),
        fr: p("{n} transcription", "{n} transcriptions"),
    }
    TranscriptAdd "transcript.add" {
        en: t("Add a transcript"),
        fr: t("Ajouter une transcription"),
    }
    CmdTranscriptAdd "cmd.transcript_add" {
        en: t("Add a transcript"),
        fr: t("Ajouter une transcription"),
    }
    TranscriptDropHint "transcript.drop_hint" {
        en: t("Paste the transcript here, or drop a file"),
        fr: t("Collez la transcription ici, ou déposez un fichier"),
    }
    TranscriptChooseFile "transcript.choose_file" {
        en: t("Choose a file\u{2026}"),
        fr: t("Choisir un fichier\u{2026}"),
    }
    TranscriptReplace "transcript.replace" {
        en: t("Replace"),
        fr: t("Remplacer"),
    }
    TranscriptLines "transcript.lines" {
        en: p("{n} line", "{n} lines"),
        fr: p("{n} ligne", "{n} lignes"),
    }
    TranscriptTitle "transcript.title" {
        en: t("Title"),
        fr: t("Titre"),
    }
    TranscriptDate "transcript.date" {
        en: t("Date"),
        fr: t("Date"),
    }
    TranscriptPeople "transcript.people" {
        en: t("People"),
        fr: t("Participants"),
    }
    TranscriptDefaultTitle "transcript.default_title" {
        en: t("Meeting {date}"),
        fr: t("Réunion du {date}"),
    }
    TranscriptSpeakersFound "transcript.speakers_found" {
        en: t("In the transcript: {names}"),
        fr: t("Dans la transcription\u{a0}: {names}"),
    }
    TranscriptNotAContact "transcript.not_a_contact" {
        en: t("Not a contact yet"),
        fr: t("Pas encore un contact"),
    }
    TranscriptAddButton "transcript.add_button" {
        en: t("Add"),
        fr: t("Ajouter"),
    }
    TranscriptErrType "transcript.err_type" {
        en: t("This kind of file can\u{2019}t be read. Use a .vtt, .srt, .txt, .md or .docx file."),
        fr: t("Ce type de fichier ne peut pas être lu. Utilisez un fichier .vtt, .srt, .txt, .md ou .docx."),
    }
    TranscriptErrLarge "transcript.err_large" {
        en: t("This file is too large: {size}. The limit is {limit}."),
        fr: t("Ce fichier est trop volumineux\u{a0}: {size}. La limite est de {limit}."),
    }
    TranscriptErrLines "transcript.err_lines" {
        en: t("This transcript has {n} lines. The limit is {limit}."),
        fr: t("Cette transcription compte {n} lignes. La limite est de {limit}."),
    }
    TranscriptErrLong "transcript.err_long" {
        en: t("This transcript is too long to keep in one piece. Split it in two."),
        fr: t("Cette transcription est trop longue pour être gardée d\u{2019}un seul tenant. Coupez-la en deux."),
    }
    TranscriptErrEmpty "transcript.err_empty" {
        en: t("There is no text in it."),
        fr: t("Il n\u{2019}y a pas de texte dedans."),
    }
    TranscriptErrUnpacked "transcript.err_unpacked" {
        en: t("This document\u{2019}s text is too large once unpacked. The limit is {limit}."),
        fr: t("Le texte de ce document est trop volumineux une fois décompressé. La limite est de {limit}."),
    }
    TranscriptErrDocx "transcript.err_docx" {
        en: t("This Word document can\u{2019}t be read."),
        fr: t("Ce document Word ne peut pas être lu."),
    }
    TranscriptFromFile "transcript.from_file" {
        en: t("From {name}"),
        fr: t("Depuis {name}"),
    }
    TranscriptPasted "transcript.pasted" {
        en: t("Pasted"),
        fr: t("Collée"),
    }
    TranscriptAdded "transcript.added" {
        en: t("Added {when} by you"),
        fr: t("Ajoutée {when} par vous"),
    }
    TranscriptNotProcessed "transcript.not_processed" {
        en: t("Not processed yet"),
        fr: t("Pas encore traitée"),
    }
    TranscriptAskClaude "transcript.ask_claude" {
        en: t("Ask Claude Code to process it: {command}"),
        fr: t("Demandez à Claude Code de la traiter\u{a0}: {command}"),
    }
    TranscriptProcessed "transcript.processed" {
        en: t("Processed {when} by Claude Code"),
        fr: t("Traitée {when} par Claude Code"),
    }
    TranscriptProcessedByYou "transcript.processed_by_you" {
        en: t("Marked processed {when} by you"),
        fr: t("Marquée traitée {when} par vous"),
    }
    TranscriptNothingFiled "transcript.nothing_filed" {
        en: t("Nothing was filed from it."),
        fr: t("Rien n\u{2019}en a été tiré."),
    }
    TranscriptOutputDeleted "transcript.output_deleted" {
        en: t("Deleted"),
        fr: t("Élément supprimé"),
    }
    TranscriptChipToProcess "transcript.chip_to_process" {
        en: t("To process"),
        fr: t("À traiter"),
    }
    TranscriptChipProcessed "transcript.chip_processed" {
        en: t("Processed"),
        fr: t("Traitée"),
    }
    TranscriptMarkNotProcessed "transcript.mark_not_processed" {
        en: t("Mark as not processed"),
        fr: t("Marquer comme non traitée"),
    }
    TranscriptDelete "transcript.delete" {
        en: t("Delete transcript"),
        fr: t("Supprimer la transcription"),
    }
    TranscriptDeleted "transcript.deleted" {
        en: t("Transcript deleted"),
        fr: t("Transcription supprimée"),
    }
    TrashKindTranscript "trash.kind_transcript" {
        en: t("Transcript"),
        fr: t("Transcription"),
    }
    ContactUseParticipant "contact.use_participant" {
        en: t("Took part"),
        fr: t("A participé"),
    }
    ContactInTranscripts "contact.in_transcripts" {
        en: t("In transcripts"),
        fr: t("Dans des transcriptions"),
    }
    TranscriptErrRead "transcript.err_read" {
        en: t("This file can\u{2019}t be read. Check that it is still there and try again."),
        fr: t("Ce fichier ne peut pas être lu. Vérifiez qu\u{2019}il est toujours là et réessayez."),
    }
    TranscriptAddPerson "transcript.add_person" {
        en: t("Add a person"),
        fr: t("Ajouter un participant"),
    }
    CmdTranscriptRename "cmd.transcript_rename" {
        en: t("Rename transcript"),
        fr: t("Renommer la transcription"),
    }
    CmdTranscriptDate "cmd.transcript_date" {
        en: t("Set meeting date\u{2026}"),
        fr: t("Définir la date de la réunion\u{2026}"),
    }
    CmdTranscriptPerson "cmd.transcript_person" {
        en: t("Add a person\u{2026}"),
        fr: t("Ajouter un participant\u{2026}"),
    }
    MenuFile "menu.file" {
        en: t("File"),
        fr: t("Fichier"),
    }
    MenuEdit "menu.edit" {
        en: t("Edit"),
        fr: t("Édition"),
    }
    MenuView "menu.view" {
        en: t("View"),
        fr: t("Affichage"),
    }
    MenuViewM "menu.view.m" {
        en: t("View"),
        fr: t("Présentation"),
    }
    MenuGo "menu.go" {
        en: t("Go"),
        fr: t("Aller"),
    }
    MenuPage "menu.page" {
        en: t("Page"),
        fr: t("Page"),
    }
    MenuTools "menu.tools" {
        en: t("Tools"),
        fr: t("Outils"),
    }
    MenuWindow "menu.window" {
        en: t("Window"),
        fr: t("Fenêtre"),
    }
    MenuHelp "menu.help" {
        en: t("Help"),
        fr: t("Aide"),
    }
    MenuButton "menu.button" {
        en: t("Menu"),
        fr: t("Menu"),
    }
    MenuTheme "menu.theme" {
        en: t("Theme"),
        fr: t("Thème"),
    }
    MenuZoom "menu.zoom" {
        en: t("Zoom"),
        fr: t("Zoom"),
    }
    MenuSetStatus "menu.set_status" {
        en: t("Set status"),
        fr: t("Définir le statut"),
    }
    CmdSearch "cmd.search" {
        en: t("Search\u{2026}"),
        fr: t("Rechercher\u{2026}"),
    }
    CmdQuit "cmd.quit" {
        en: t("Quit Acta"),
        fr: t("Quitter Acta"),
    }
    CmdAbout "cmd.about" {
        en: t("About Acta"),
        fr: t("À propos d\u{2019}Acta"),
    }
    CmdSelectAll "cmd.select_all" {
        en: t("Select all"),
        fr: t("Tout sélectionner"),
    }
    CmdMoveTo "cmd.move_to" {
        en: t("Move to\u{2026}"),
        fr: t("Déplacer vers\u{2026}"),
    }
    CmdGoTrash "cmd.go_trash" {
        en: t("Go to trash"),
        fr: t("Aller à la corbeille"),
    }
    CmdInboxOpen "cmd.inbox_open" {
        en: t("Show open notes"),
        fr: t("Afficher les notes à traiter"),
    }
    CmdInboxFiled "cmd.inbox_filed" {
        en: t("Show filed notes"),
        fr: t("Afficher les notes classées"),
    }
    CmdUnfile "cmd.unfile" {
        en: t("Unfile"),
        fr: t("Remettre à traiter"),
    }
    CmdNewBranch "cmd.new_branch" {
        en: t("New branch\u{2026}"),
        fr: t("Nouvelle branche\u{2026}"),
    }
    CmdClearBrowser "cmd.clear_browser" {
        en: t("Clear browser data\u{2026}"),
        fr: t("Effacer les données du navigateur\u{2026}"),
    }
    MenuAppSettings "menu.app.settings" {
        en: t("Settings\u{2026}"),
        fr: t("Réglages\u{2026}"),
    }
    MenuAppServices "menu.app.services" {
        en: t("Services"),
        fr: t("Services"),
    }
    MenuAppHide "menu.app.hide" {
        en: t("Hide Acta"),
        fr: t("Masquer Acta"),
    }
    MenuAppHideOthers "menu.app.hide_others" {
        en: t("Hide others"),
        fr: t("Masquer les autres"),
    }
    MenuAppShowAll "menu.app.show_all" {
        en: t("Show all"),
        fr: t("Tout afficher"),
    }
    MenuWindowMinimize "menu.window.minimize" {
        en: t("Minimize"),
        fr: t("Placer dans le Dock"),
    }
    MenuWindowZoom "menu.window.zoom" {
        en: t("Zoom"),
        fr: t("Zoom"),
    }
    ShortcutsMenuBar "shortcuts.menu_bar" {
        en: t("Menu bar"),
        fr: t("Barre de menus"),
    }
    VaultStatusLocked "vault.status.locked" {
        en: t("Vault locked"),
        fr: t("Accès verrouillés"),
    }
    VaultStatusUnlocked "vault.status.unlocked" {
        en: t("Vault unlocked"),
        fr: t("Accès déverrouillés"),
    }
    VaultStatusLocksAt "vault.status.locks_at" {
        en: t("Locks at {time} if unused"),
        fr: t("Se verrouillent à {time} sans utilisation"),
    }
    VaultStatusLocksQuit "vault.status.locks_quit" {
        en: t("Locks when Acta quits"),
        fr: t("Se verrouillent quand Acta se ferme"),
    }
    VaultLock "vault.lock" {
        en: t("Lock vault"),
        fr: t("Verrouiller les accès"),
    }
    CmdVaultGo "cmd.vault_go" {
        en: t("Go to vault"),
        fr: t("Aller aux accès"),
    }
    CmdVaultLock "cmd.vault_lock" {
        en: t("Lock vault"),
        fr: t("Verrouiller les accès"),
    }
    CmdVaultUnlock "cmd.vault_unlock" {
        en: t("Unlock vault"),
        fr: t("Déverrouiller les accès"),
    }
    CmdVaultCreate "cmd.vault_create" {
        en: t("Create the vault\u{2026}"),
        fr: t("Activer les accès\u{2026}"),
    }
    CmdVaultUnlockRecovery "cmd.vault_unlock_recovery" {
        en: t("Unlock with recovery key\u{2026}"),
        fr: t("Déverrouiller avec la clé de récupération\u{2026}"),
    }
    CmdVaultReplaceRecovery "cmd.vault_replace_recovery" {
        en: t("Replace recovery key\u{2026}"),
        fr: t("Remplacer la clé de récupération\u{2026}"),
    }
    CmdVaultMakeRecovery "cmd.vault_make_recovery" {
        en: t("Make a recovery key\u{2026}"),
        fr: t("Créer une clé de récupération\u{2026}"),
    }
    CmdVaultChangeMaster "cmd.vault_change_master" {
        en: t("Change master password\u{2026}"),
        fr: t("Modifier le mot de passe principal\u{2026}"),
    }
    CmdVaultSettings "cmd.vault_settings" {
        en: t("Vault settings"),
        fr: t("Paramètres des accès"),
    }
    VaultCreateTitle "vault.create.title" {
        en: t("Create the vault"),
        fr: t("Activer les accès"),
    }
    VaultCreatePinTitle "vault.create.pin_title" {
        en: t("Set up a Windows Hello PIN first"),
        fr: t("Configurez d\u{2019}abord un code PIN Windows Hello"),
    }
    VaultCreatePinBody "vault.create.pin_body" {
        en: t("The vault unlocks with Windows Hello: a PIN, your face or your fingerprint. Add a PIN in Windows\u{2019} sign-in options, then come back: this dialog goes on by itself."),
        fr: t("Les accès se déverrouillent avec Windows Hello\u{a0}: un code PIN, votre visage ou votre empreinte. Ajoutez un code PIN dans les options de connexion de Windows, puis revenez\u{a0}: cette fenêtre reprend d\u{2019}elle-même."),
    }
    VaultCreateOpenSignin "vault.create.open_signin" {
        en: t("Open sign-in options"),
        fr: t("Ouvrir les options de connexion"),
    }
    VaultCreateHelloBody "vault.create.hello_body" {
        en: t("Windows Hello unlocks the vault: your PIN, face or fingerprint, as when you sign in to Windows. Acta also gives you a recovery key, for when Windows Hello is reset or you move to another computer."),
        fr: t("Windows Hello déverrouille les accès\u{a0}: votre code PIN, votre visage ou votre empreinte, comme à l\u{2019}ouverture de session Windows. Acta vous donne aussi une clé de récupération, pour le cas où Windows Hello serait réinitialisé ou si vous changez d\u{2019}ordinateur."),
    }
    VaultCreateContinue "vault.create.continue" {
        en: t("Continue"),
        fr: t("Continuer"),
    }
    VaultRecoveryTitle "vault.recovery.title" {
        en: t("Your recovery key"),
        fr: t("Votre clé de récupération"),
    }
    VaultRecoveryTitleNew "vault.recovery.title_new" {
        en: t("Your new recovery key"),
        fr: t("Votre nouvelle clé de récupération"),
    }
    VaultRecoveryBody "vault.recovery.body" {
        en: t("If Windows Hello is reset or you move to another computer, these 24 words open the vault. Acta shows them only now and does not keep them. Without them and without Windows Hello, the values in the vault are lost for good; titles, usernames and sites stay readable."),
        fr: t("Si Windows Hello est réinitialisé ou si vous changez d\u{2019}ordinateur, ces 24 mots ouvrent les accès. Acta ne les montre qu\u{2019}ici et ne les garde pas. Sans eux et sans Windows Hello, les valeurs des accès sont perdues pour de bon\u{202f}; les titres, noms d\u{2019}utilisateur et sites restent lisibles."),
    }
    VaultRecoveryHint "vault.recovery.hint" {
        en: t("Keep it off this computer: anything running as you, Claude Code included, can read files here."),
        fr: t("Gardez-la hors de cet ordinateur\u{a0}: tout ce qui s\u{2019}exécute sous votre compte, Claude Code compris, peut lire les fichiers qui s\u{2019}y trouvent."),
    }
    VaultRecoveryPrint "vault.recovery.print" {
        en: t("Print\u{2026}"),
        fr: t("Imprimer\u{2026}"),
    }
    VaultRecoveryPrintFailed "vault.recovery.print_failed" {
        en: t("Could not print. Check the printer and its paper size, then try again."),
        fr: t("Impression impossible. Vérifiez l\u{2019}imprimante et la taille du papier, puis réessayez."),
    }
    VaultRecoverySave "vault.recovery.save" {
        en: t("Save as file\u{2026}"),
        fr: t("Enregistrer dans un fichier\u{2026}"),
    }
    VaultRecoveryFileName "vault.recovery.file_name" {
        en: t("Acta vault recovery key"),
        fr: t("Clé de récupération des accès Acta"),
    }
    VaultRecoverySaved "vault.recovery.saved" {
        en: t("Saved as {file}"),
        fr: t("Enregistrée sous {file}"),
    }
    VaultRecoverySaveFailed "vault.recovery.save_failed" {
        en: t("Could not save the file. {reason}"),
        fr: t("Impossible d\u{2019}enregistrer le fichier. {reason}"),
    }
    VaultRecoveryKept "vault.recovery.kept" {
        en: t("I have kept it"),
        fr: t("Je l\u{2019}ai conservée"),
    }
    VaultCreateHelloFailed "vault.create.hello_failed" {
        en: t("Windows Hello did not confirm, so the vault was not created. Try again."),
        fr: t("Windows Hello n\u{2019}a pas confirmé\u{a0}: les accès n\u{2019}ont pas été activés. Réessayez."),
    }
    VaultRecoveryHelloFailed "vault.recovery.hello_failed" {
        en: t("Windows Hello did not confirm, so nothing was saved. Try again."),
        fr: t("Windows Hello n\u{2019}a pas confirmé\u{a0}: rien n\u{2019}a été enregistré. Réessayez."),
    }
    VaultCreateFailed "vault.create.failed" {
        en: t("The vault could not be created. Nothing was saved. Try again."),
        fr: t("Les accès n\u{2019}ont pas pu être activés. Rien n\u{2019}a été enregistré. Réessayez."),
    }
    VaultCreateBody "vault.create.body" {
        en: t("Choose a master password. It seals every secret you keep here."),
        fr: t("Choisissez un mot de passe principal. Il scelle chaque secret gardé ici."),
    }
    VaultMaster "vault.master" {
        en: t("Master password"),
        fr: t("Mot de passe principal"),
    }
    VaultMasterRepeat "vault.master_repeat" {
        en: t("Repeat the master password"),
        fr: t("Répétez le mot de passe principal"),
    }
    VaultMasterShort "vault.master.short" {
        en: t("At least {n} characters"),
        fr: t("Au moins {n} caractères"),
    }
    VaultMasterWeak "vault.master.weak" {
        en: t("Weak: a longer password is safer"),
        fr: t("Faible\u{a0}: un mot de passe plus long est plus sûr"),
    }
    VaultMasterFair "vault.master.fair" {
        en: t("Fair: a few more words make it strong"),
        fr: t("Moyen\u{a0}: quelques mots de plus le rendent solide"),
    }
    VaultMasterStrong "vault.master.strong" {
        en: t("Strong"),
        fr: t("Solide"),
    }
    VaultMasterMismatch "vault.master.mismatch" {
        en: t("The two passwords differ."),
        fr: t("Les deux mots de passe diffèrent."),
    }
    VaultCreateWriteTitle "vault.create.write_title" {
        en: t("Write it down"),
        fr: t("Notez-le"),
    }
    VaultCreateWriteBody "vault.create.write_body" {
        en: t("If you forget your master password, the values in the vault are lost for good. Acta cannot recover them, and nobody else can. Titles, usernames and sites stay readable."),
        fr: t("Si vous oubliez votre mot de passe principal, les valeurs des accès sont perdues pour de bon. Acta ne peut pas les récupérer, et personne d\u{2019}autre non plus. Les titres, noms d\u{2019}utilisateur et sites restent lisibles."),
    }
    VaultCreateWritten "vault.create.written" {
        en: t("I have written down my master password or stored it somewhere safe"),
        fr: t("J\u{2019}ai noté mon mot de passe principal ou je l\u{2019}ai rangé en lieu sûr"),
    }
    VaultCreateBack "vault.create.back" {
        en: t("Back"),
        fr: t("Retour"),
    }
    VaultCreateConfirm "vault.create.confirm" {
        en: t("Create vault"),
        fr: t("Activer les accès"),
    }
    VaultCreating "vault.creating" {
        en: t("Creating the vault\u{2026}"),
        fr: t("Activation des accès\u{2026}"),
    }
    VaultUnlockTitle "vault.unlock.title" {
        en: t("Unlock the vault"),
        fr: t("Déverrouiller les accès"),
    }
    VaultUnlockHelloFailed "vault.unlock.hello_failed" {
        en: t("Windows Hello did not unlock the vault."),
        fr: t("Windows Hello n\u{2019}a pas déverrouillé les accès."),
    }
    VaultUnlockTryAgain "vault.unlock.try_again" {
        en: t("Try again"),
        fr: t("Réessayer"),
    }
    VaultUnlockUseRecovery "vault.unlock.use_recovery" {
        en: t("Use the recovery key\u{2026}"),
        fr: t("Utiliser la clé de récupération\u{2026}"),
    }
    VaultRecoveryUnlockTitle "vault.recovery.unlock_title" {
        en: t("Unlock with your recovery key"),
        fr: t("Déverrouiller avec votre clé de récupération"),
    }
    VaultRecoveryBodyReset "vault.recovery.body_reset" {
        en: t("Windows Hello was reset on this computer, so it no longer opens the vault. Type your recovery key to unlock it; then set up Windows Hello again."),
        fr: t("Windows Hello a été réinitialisé sur cet ordinateur et n\u{2019}ouvre plus les accès. Saisissez votre clé de récupération pour les déverrouiller, puis configurez à nouveau Windows Hello."),
    }
    VaultRecoveryBodyNotSet "vault.recovery.body_not_set" {
        en: t("Windows Hello does not unlock the vault on this computer yet. Type your recovery key to unlock it."),
        fr: t("Windows Hello ne déverrouille pas encore les accès sur cet ordinateur. Saisissez votre clé de récupération pour les déverrouiller."),
    }
    VaultRecoveryBodyPlain "vault.recovery.body_plain" {
        en: t("Type the 24 words of your recovery key."),
        fr: t("Saisissez les 24 mots de votre clé de récupération."),
    }
    VaultRecoveryPlaceholder "vault.recovery.placeholder" {
        en: t("The 24 words, in order"),
        fr: t("Les 24 mots, dans l\u{2019}ordre"),
    }
    VaultRecoveryCount "vault.recovery.count" {
        en: t("{n} of 24 words"),
        fr: t("{n} mots sur 24"),
    }
    VaultRecoveryUnknownWord "vault.recovery.unknown_word" {
        en: t("“{word}” is not a word of a recovery key."),
        fr: t("«\u{202f}{word}\u{202f}» n\u{2019}est pas un mot de clé de récupération."),
    }
    VaultRecoveryInvalid "vault.recovery.invalid" {
        en: t("These words are not a recovery key. Check each one against your copy."),
        fr: t("Ces mots ne forment pas une clé de récupération. Vérifiez-les un par un avec votre copie."),
    }
    VaultRecoveryWrong "vault.recovery.wrong" {
        en: t("This is not the recovery key of this vault."),
        fr: t("Ce n\u{2019}est pas la clé de récupération de vos accès."),
    }
    VaultRecoveryOpenFile "vault.recovery.open_file" {
        en: t("Open the saved file\u{2026}"),
        fr: t("Ouvrir le fichier enregistré\u{2026}"),
    }
    VaultRecoveryFileInvalid "vault.recovery.file_invalid" {
        en: t("This file holds no recovery key."),
        fr: t("Ce fichier ne contient pas de clé de récupération."),
    }
    VaultUnlockConfirm "vault.unlock.confirm" {
        en: t("Unlock"),
        fr: t("Déverrouiller"),
    }
    VaultUnlocking "vault.unlocking" {
        en: t("Unlocking\u{2026}"),
        fr: t("Déverrouillage\u{2026}"),
    }
    VaultUnlockWrong "vault.unlock.wrong" {
        en: t("Wrong master password."),
        fr: t("Mot de passe principal incorrect."),
    }
    VaultUnlockDamaged "vault.unlock.damaged" {
        en: t("The vault\u{2019}s key record is damaged, so the vault cannot be unlocked. Titles, usernames and sites are intact. A snapshot from before the damage can bring it back."),
        fr: t("L\u{2019}enregistrement de la clé des accès est endommagé\u{a0}: les accès ne peuvent pas être déverrouillés. Les titres, noms d\u{2019}utilisateur et sites sont intacts. Un instantané antérieur aux dégâts peut le rétablir."),
    }
    VaultHelloSetupTitle "vault.hello_setup.title" {
        en: t("Set up Windows Hello again"),
        fr: t("Configurer à nouveau Windows Hello"),
    }
    VaultHelloSetupTitleNew "vault.hello_setup.title_new" {
        en: t("Set up Windows Hello for the vault"),
        fr: t("Configurer Windows Hello pour les accès"),
    }
    VaultHelloSetupBody "vault.hello_setup.body" {
        en: t("So that your PIN, face or fingerprint unlocks the vault on this computer."),
        fr: t("Pour que votre code PIN, votre visage ou votre empreinte déverrouille les accès sur cet ordinateur."),
    }
    VaultHelloSetupConfirm "vault.hello_setup.confirm" {
        en: t("Set up Windows Hello"),
        fr: t("Configurer Windows Hello"),
    }
    VaultHelloSetupFailed "vault.hello_setup.failed" {
        en: t("Windows Hello did not confirm. Try again, or choose Later."),
        fr: t("Windows Hello n\u{2019}a pas confirmé. Réessayez, ou choisissez Plus tard."),
    }
    VaultHelloSetupPinNeeded "vault.hello_setup.pin_needed" {
        en: t("Windows Hello is not set up on this computer. Add a PIN in Windows\u{2019} sign-in options, then set it up here."),
        fr: t("Windows Hello n\u{2019}est pas configuré sur cet ordinateur. Ajoutez un code PIN dans les options de connexion de Windows, puis configurez-le ici."),
    }
    VaultSetupLater "vault.setup.later" {
        en: t("Later"),
        fr: t("Plus tard"),
    }
    VaultChanging "vault.changing" {
        en: t("Changing\u{2026}"),
        fr: t("Modification\u{2026}"),
    }
    VaultChangeMasterEllipsis "vault.change_master_ellipsis" {
        en: t("Change master password\u{2026}"),
        fr: t("Modifier le mot de passe principal\u{2026}"),
    }
    VaultChangeTitle "vault.change.title" {
        en: t("Change master password"),
        fr: t("Modifier le mot de passe principal"),
    }
    VaultChangeCurrent "vault.change.current" {
        en: t("Current master password"),
        fr: t("Mot de passe principal actuel"),
    }
    VaultChangeNew "vault.change.new" {
        en: t("New master password"),
        fr: t("Nouveau mot de passe principal"),
    }
    VaultChangeRepeat "vault.change.repeat" {
        en: t("Repeat the new master password"),
        fr: t("Répétez le nouveau mot de passe principal"),
    }
    VaultChangeBackupsNote "vault.change.backups_note" {
        en: t("Backups made before today still open with your previous master password."),
        fr: t("Les sauvegardes faites avant aujourd\u{2019}hui s\u{2019}ouvrent toujours avec votre ancien mot de passe principal."),
    }
    VaultChangeConfirm "vault.change.confirm" {
        en: t("Change master password"),
        fr: t("Modifier le mot de passe principal"),
    }
    VaultReplaceRecoveryEllipsis "vault.replace_recovery_ellipsis" {
        en: t("Replace recovery key\u{2026}"),
        fr: t("Remplacer la clé de récupération\u{2026}"),
    }
    VaultMakeRecoveryEllipsis "vault.make_recovery_ellipsis" {
        en: t("Make a recovery key\u{2026}"),
        fr: t("Créer une clé de récupération\u{2026}"),
    }
    SettingsVault "settings.vault" {
        en: t("Vault"),
        fr: t("Accès"),
    }
    SettingsVaultNoneHint "settings.vault.none_hint" {
        en: t("Passwords, keys and certificates, sealed until you unlock the vault."),
        fr: t("Mots de passe, clés et certificats, scellés jusqu\u{2019}à ce que vous déverrouilliez les accès."),
    }
    SettingsVaultLockAfter "settings.vault.lock_after" {
        en: t("Lock after"),
        fr: t("Verrouiller après"),
    }
    SettingsVaultLock5m "settings.vault.lock.5m" {
        en: t("5 minutes"),
        fr: t("5 minutes"),
    }
    SettingsVaultLock15m "settings.vault.lock.15m" {
        en: t("15 minutes"),
        fr: t("15 minutes"),
    }
    SettingsVaultLock30m "settings.vault.lock.30m" {
        en: t("30 minutes"),
        fr: t("30 minutes"),
    }
    SettingsVaultLock1h "settings.vault.lock.1h" {
        en: t("1 hour"),
        fr: t("1 heure"),
    }
    SettingsVaultLock2h "settings.vault.lock.2h" {
        en: t("2 hours"),
        fr: t("2 heures"),
    }
    SettingsVaultLock4h "settings.vault.lock.4h" {
        en: t("4 hours"),
        fr: t("4 heures"),
    }
    SettingsVaultLock8h "settings.vault.lock.8h" {
        en: t("8 hours"),
        fr: t("8 heures"),
    }
    SettingsVaultLockQuit "settings.vault.lock.quit" {
        en: t("When Acta quits"),
        fr: t("À la fermeture d\u{2019}Acta"),
    }
    SettingsVaultLockHint "settings.vault.lock_hint" {
        en: t("Without use. It also locks when you lock your computer or it sleeps."),
        fr: t("Sans utilisation. Ils se verrouillent aussi quand vous verrouillez votre ordinateur ou qu\u{2019}il se met en veille."),
    }
    SettingsVaultMaster "settings.vault.master" {
        en: t("Master password"),
        fr: t("Mot de passe principal"),
    }
    SettingsVaultMasterChanged "settings.vault.master_changed" {
        en: t("Changed {when}"),
        fr: t("Modifié {when}"),
    }
    SettingsVaultHello "settings.vault.hello" {
        en: t("Windows Hello"),
        fr: t("Windows Hello"),
    }
    SettingsVaultHelloOn "settings.vault.hello_on" {
        en: t("Your PIN, face or fingerprint unlocks the vault."),
        fr: t("Votre code PIN, votre visage ou votre empreinte déverrouille les accès."),
    }
    SettingsVaultHelloOff "settings.vault.hello_off" {
        en: t("Not set up: the vault asks for your recovery key."),
        fr: t("Non configuré\u{a0}: les accès demandent votre clé de récupération."),
    }
    SettingsVaultRecovery "settings.vault.recovery" {
        en: t("Recovery key"),
        fr: t("Clé de récupération"),
    }
    SettingsVaultRecoveryNone "settings.vault.recovery_none" {
        en: t("No recovery key yet"),
        fr: t("Pas encore de clé de récupération"),
    }
    SettingsVaultRecoveryHint "settings.vault.recovery_hint" {
        en: t("Made {date}. Opens the vault if Windows Hello is reset or on another computer."),
        fr: t("Créée le {date}. Ouvre les accès si Windows Hello est réinitialisé, ou sur un autre ordinateur."),
    }
    VaultMasterSetupTitle "vault.master_setup.title" {
        en: t("Choose a master password"),
        fr: t("Choisissez un mot de passe principal"),
    }
    VaultMasterSetupBody "vault.master_setup.body" {
        en: t("It unlocks the vault on this computer. Your recovery key still opens it too."),
        fr: t("Il déverrouille les accès sur cet ordinateur. Votre clé de récupération les ouvre toujours aussi."),
    }
    VaultMasterSetupConfirm "vault.master_setup.confirm" {
        en: t("Set master password"),
        fr: t("Définir le mot de passe principal"),
    }
    VaultForeignTitle "vault.foreign.title" {
        en: t("Entries from a backup"),
        fr: t("Accès d\u{2019}une sauvegarde"),
    }
    VaultForeignStep "vault.foreign.step" {
        en: t("Entries from a backup ({i} of {n})"),
        fr: t("Accès d\u{2019}une sauvegarde ({i} sur {n})"),
    }
    VaultForeignBody "vault.foreign.body" {
        en: p("{n} entry from a backup needs that backup\u{2019}s passphrase.", "{n} entries from a backup need that backup\u{2019}s passphrase."),
        fr: p("{n} accès d\u{2019}une sauvegarde demande la phrase secrète de cette sauvegarde.", "{n} accès d\u{2019}une sauvegarde demandent la phrase secrète de cette sauvegarde."),
    }
    VaultForeignBodyRecovery "vault.foreign.body_recovery" {
        en: p("{n} entry from a backup needs that vault\u{2019}s recovery key.", "{n} entries from a backup need that vault\u{2019}s recovery key."),
        fr: p("{n} accès d\u{2019}une sauvegarde demande la clé de récupération de cet autre Acta.", "{n} accès d\u{2019}une sauvegarde demandent la clé de récupération de cet autre Acta."),
    }
    VaultForeignBodyMaster "vault.foreign.body_master" {
        en: p("{n} entry from a backup needs that vault\u{2019}s master password.", "{n} entries from a backup need that vault\u{2019}s master password."),
        fr: p("{n} accès d\u{2019}une sauvegarde demande le mot de passe principal de cet autre Acta.", "{n} accès d\u{2019}une sauvegarde demandent le mot de passe principal de cet autre Acta."),
    }
    VaultForeignImported "vault.foreign.imported" {
        en: t("Imported {date}"),
        fr: t("Importés le {date}"),
    }
    VaultForeignPlaceholder "vault.foreign.placeholder" {
        en: t("That backup\u{2019}s passphrase"),
        fr: t("Phrase secrète de cette sauvegarde"),
    }
    VaultForeignPlaceholderMaster "vault.foreign.placeholder_master" {
        en: t("That vault\u{2019}s master password"),
        fr: t("Mot de passe principal de cet autre Acta"),
    }
    VaultForeignUseRecovery "vault.foreign.use_recovery" {
        en: t("Use that vault\u{2019}s recovery key instead"),
        fr: t("Utiliser plutôt la clé de récupération de cet autre Acta"),
    }
    VaultForeignUseMaster "vault.foreign.use_master" {
        en: t("Use that vault\u{2019}s master password instead"),
        fr: t("Utiliser plutôt le mot de passe principal de cet autre Acta"),
    }
    VaultForeignSkip "vault.foreign.skip" {
        en: t("Skip"),
        fr: t("Plus tard"),
    }
    VaultForeignDelete "vault.foreign.delete" {
        en: t("Delete them\u{2026}"),
        fr: t("Les supprimer\u{2026}"),
    }
    VaultForeignWrong "vault.foreign.wrong" {
        en: t("Wrong passphrase for this backup."),
        fr: t("Phrase secrète incorrecte pour cette sauvegarde."),
    }
    VaultForeignWrongRecovery "vault.foreign.wrong_recovery" {
        en: t("This is not the recovery key of that backup\u{2019}s vault."),
        fr: t("Ce n\u{2019}est pas la clé de récupération des accès de cette sauvegarde."),
    }
    VaultForeignWrongMaster "vault.foreign.wrong_master" {
        en: t("Wrong master password for that vault."),
        fr: t("Mot de passe principal incorrect pour cet autre Acta."),
    }
    VaultForeignDamaged "vault.foreign.damaged" {
        en: p("{n} entry still holds a value that could not be decrypted. It may be damaged.", "{n} entries still hold values that could not be decrypted. They may be damaged."),
        fr: p("{n} accès contient encore une valeur qui n\u{2019}a pas pu être déchiffrée. Elle est peut-être endommagée.", "{n} accès contiennent encore des valeurs qui n\u{2019}ont pas pu être déchiffrées. Elles sont peut-être endommagées."),
    }
    VaultForeignDeleteTitle "vault.foreign.delete_title" {
        en: p("Delete {n} entry from a backup?", "Delete {n} entries from a backup?"),
        fr: p("Supprimer {n} accès d\u{2019}une sauvegarde\u{202f}?", "Supprimer {n} accès d\u{2019}une sauvegarde\u{202f}?"),
    }
    VaultForeignDeleteBody "vault.foreign.delete_body" {
        en: t("Their secrets cannot be opened without that backup\u{2019}s passphrase, recovery key or master password. Titles, usernames and sites go too. The backup file still holds them."),
        fr: t("Leurs secrets ne peuvent pas s\u{2019}ouvrir sans la phrase secrète, la clé de récupération ou le mot de passe principal de cette sauvegarde. Les titres, noms d\u{2019}utilisateur et sites partent aussi. Le fichier de sauvegarde les contient toujours."),
    }
    VaultForeignDeleteConfirm "vault.foreign.delete_confirm" {
        en: t("Delete entries"),
        fr: t("Supprimer les accès"),
    }
    VaultReplaceTitle "vault.replace.title" {
        en: t("Replace the recovery key"),
        fr: t("Remplacer la clé de récupération"),
    }
    VaultReplaceBody "vault.replace.body" {
        en: t("Acta makes a new recovery key, and the current one stops opening the vault. Backups made before today still open with the current one, and with their own passphrase."),
        fr: t("Acta crée une nouvelle clé de récupération, et l\u{2019}actuelle cesse d\u{2019}ouvrir les accès. Les sauvegardes faites avant aujourd\u{2019}hui s\u{2019}ouvrent toujours avec l\u{2019}actuelle, et avec leur propre phrase secrète."),
    }
    VaultCopiedToast "vault.copied_toast" {
        en: t("Copied. The clipboard clears in 30 s."),
        fr: t("Copié. Le presse-papiers sera vidé dans 30 s."),
    }
    VaultCopyFailed "vault.copy_failed" {
        en: t("Could not copy: another program is holding the clipboard. Try again."),
        fr: t("Copie impossible\u{a0}: un autre programme occupe le presse-papiers. Réessayez."),
    }
    VaultClearFailed "vault.clear_failed" {
        en: t("Could not clear the clipboard. Copy something else to replace the password."),
        fr: t("Impossible de vider le presse-papiers. Copiez autre chose pour remplacer le mot de passe."),
    }
    CmdVaultNew "cmd.vault_new" {
        en: t("New vault entry"),
        fr: t("Nouvel accès"),
    }
    CmdVaultEntryGo "cmd.vault_entry_go" {
        en: t("Go to vault entry\u{2026}"),
        fr: t("Aller à un accès\u{2026}"),
    }
    CmdVaultRename "cmd.vault_rename" {
        en: t("Rename vault entry"),
        fr: t("Renommer l\u{2019}accès"),
    }
    CmdVaultReveal "cmd.vault_reveal" {
        en: t("Reveal password"),
        fr: t("Afficher le mot de passe"),
    }
    CmdVaultRevealSecret "cmd.vault_reveal.secret" {
        en: t("Reveal secret"),
        fr: t("Afficher le secret"),
    }
    CmdVaultRevealNote "cmd.vault_reveal.note" {
        en: t("Reveal note"),
        fr: t("Afficher la note"),
    }
    CmdVaultGenerate "cmd.vault_generate" {
        en: t("Generate password\u{2026}"),
        fr: t("Générer un mot de passe\u{2026}"),
    }
    CmdVaultMove "cmd.vault_move" {
        en: t("Move vault entry to\u{2026}"),
        fr: t("Déplacer l\u{2019}accès vers\u{2026}"),
    }
    CmdVaultChangeKind "cmd.vault_change_kind" {
        en: t("Change kind\u{2026}"),
        fr: t("Changer de catégorie\u{2026}"),
    }
    CmdVaultDelete "cmd.vault_delete" {
        en: t("Delete vault entry"),
        fr: t("Supprimer l\u{2019}accès"),
    }
    CmdVaultEnvPaste "cmd.vault_env_paste" {
        en: t("Paste .env"),
        fr: t("Coller un .env"),
    }
    CmdVaultEnvImport "cmd.vault_env_import" {
        en: t("Import .env file\u{2026}"),
        fr: t("Importer un fichier .env\u{2026}"),
    }
    CmdVaultFileChoose "cmd.vault_file_choose" {
        en: t("Choose file\u{2026}"),
        fr: t("Choisir un fichier\u{2026}"),
    }
    TrashKindVault "trash.kind_vault" {
        en: t("Vault entry"),
        fr: t("Accès"),
    }
    VaultTitle "vault.title" {
        en: t("Vault"),
        fr: t("Accès"),
    }
    VaultScopeProject "vault.scope_project" {
        en: t("{level} · {entries}"),
        fr: t("{level} · {entries}"),
    }
    VaultScopeAll "vault.scope_all" {
        en: t("All projects · {entries}"),
        fr: t("Tous les projets · {entries}"),
    }
    VaultCount "vault.count" {
        en: p("{n} entry", "{n} entries"),
        fr: p("{n} accès", "{n} accès"),
    }
    VaultScopeLocked "vault.scope_locked" {
        en: t("Locked"),
        fr: t("Verrouillés"),
    }
    VaultHelpStage1 "vault.help_stage1" {
        en: t("Passwords, keys and certificates, sealed until you unlock the vault."),
        fr: t("Mots de passe, clés et certificats, scellés jusqu\u{2019}à ce que vous déverrouilliez les accès."),
    }
    VaultHelpDetailsStage1 "vault.help_details_stage1" {
        en: t("While the vault is unlocked, a program running as you could read Acta\u{2019}s memory: lock the vault when you step away."),
        fr: t("Tant que les accès sont déverrouillés, un programme lancé sous votre compte pourrait lire la mémoire d\u{2019}Acta\u{a0}: verrouillez les accès quand vous vous absentez."),
    }
    VaultSearch "vault.search" {
        en: t("Search the vault"),
        fr: t("Rechercher dans les accès"),
    }
    VaultUnlockEllipsis "vault.unlock_ellipsis" {
        en: t("Unlock\u{2026}"),
        fr: t("Déverrouiller\u{2026}"),
    }
    VaultNew "vault.new" {
        en: t("New entry"),
        fr: t("Nouvel accès"),
    }
    VaultNewHere "vault.new_here" {
        en: t("New entry here"),
        fr: t("Nouvel accès ici"),
    }
    VaultOpen "vault.open" {
        en: t("Open"),
        fr: t("Ouvrir"),
    }
    VaultColTitle "vault.col.title" {
        en: t("Title"),
        fr: t("Titre"),
    }
    VaultColUsername "vault.col.username" {
        en: t("Username"),
        fr: t("Nom d\u{2019}utilisateur"),
    }
    VaultColHosts "vault.col.hosts" {
        en: t("Hosts"),
        fr: t("Hôtes"),
    }
    VaultColUsed "vault.col.used" {
        en: t("Last used"),
        fr: t("Dernière utilisation"),
    }
    VaultSitesMore "vault.sites_more" {
        en: t("+{n}"),
        fr: t("+{n}"),
    }
    VaultCopyMainLogin "vault.copy_main.login" {
        en: t("Copy password"),
        fr: t("Copier le mot de passe"),
    }
    VaultCopyMainSecret "vault.copy_main.secret" {
        en: t("Copy secret"),
        fr: t("Copier le secret"),
    }
    VaultCopyMainNote "vault.copy_main.note" {
        en: t("Copy note"),
        fr: t("Copier la note"),
    }
    VaultCopyUsername "vault.copy_username" {
        en: t("Copy username"),
        fr: t("Copier le nom d\u{2019}utilisateur"),
    }
    VaultUnlockAndCopy "vault.unlock_and_copy" {
        en: t("Unlock and copy password"),
        fr: t("Déverrouiller et copier le mot de passe"),
    }
    VaultCopyTotp "vault.copy_totp" {
        en: t("Copy one-time code"),
        fr: t("Copier le code à usage unique"),
    }
    VaultDelete "vault.delete" {
        en: t("Delete entry"),
        fr: t("Supprimer l\u{2019}accès"),
    }
    VaultDeleted "vault.deleted" {
        en: t("Vault entry deleted."),
        fr: t("Accès supprimé."),
    }
    VaultNoneTitle "vault.none.title" {
        en: t("No vault yet"),
        fr: t("Accès pas encore activés"),
    }
    VaultNoneBodyStage1 "vault.none.body_stage1" {
        en: t("Keep passwords, keys and certificates here, sealed until you unlock the vault."),
        fr: t("Gardez ici vos mots de passe, clés et certificats, scellés jusqu\u{2019}à ce que vous déverrouilliez les accès."),
    }
    VaultCreateEllipsis "vault.create_ellipsis" {
        en: t("Create the vault\u{2026}"),
        fr: t("Activer les accès\u{2026}"),
    }
    VaultEmptyTitle "vault.empty.title" {
        en: t("The vault is empty"),
        fr: t("Aucun accès pour l\u{2019}instant"),
    }
    VaultEmptyBody "vault.empty.body" {
        en: t("Add logins, API keys, servers, databases, .env variables, certificates and notes."),
        fr: t("Ajoutez des comptes, des clés d\u{2019}API, des serveurs, des bases de données, des variables .env, des certificats et des notes."),
    }
    VaultEmptyBodyProject "vault.empty.body_project" {
        en: t("Keep this project\u{2019}s logins, keys, servers and certificates here. Claude Code, working on it, sees only these and those of All projects."),
        fr: t("Gardez ici les comptes, clés, serveurs et certificats de ce projet. Claude Code, quand il y travaille, ne voit que ceux-ci et ceux de Tous les projets."),
    }
    VaultNoMatch "vault.no_match" {
        en: t("No entry matches “{query}”."),
        fr: t("Aucun accès ne correspond à «\u{202f}{query}\u{202f}»."),
    }
    VaultKindLogin "vault.kind.login" {
        en: t("Login"),
        fr: t("Compte"),
    }
    VaultKindApiToken "vault.kind.api_key" {
        en: t("API key"),
        fr: t("Clé d\u{2019}API"),
    }
    VaultKindServer "vault.kind.server" {
        en: t("Server"),
        fr: t("Serveur"),
    }
    VaultKindDatabase "vault.kind.database" {
        en: t("Database"),
        fr: t("Base de données"),
    }
    VaultKindEnv "vault.kind.env" {
        en: t("Environment variables"),
        fr: t("Variables d\u{2019}environnement"),
    }
    VaultKindFile "vault.kind.file" {
        en: t("Certificate or file"),
        fr: t("Certificat ou fichier"),
    }
    VaultKindNote "vault.kind.note" {
        en: t("Secret note"),
        fr: t("Note secrète"),
    }
    VaultTitlePlaceholder "vault.title_placeholder" {
        en: t("Title, such as GitHub"),
        fr: t("Titre, par exemple GitHub"),
    }
    VaultTitlePlaceholderApiToken "vault.title_placeholder.api_key" {
        en: t("Title, such as Stripe live key"),
        fr: t("Titre, par exemple Clé Stripe de production"),
    }
    VaultTitlePlaceholderServer "vault.title_placeholder.server" {
        en: t("Title, such as Client web server"),
        fr: t("Titre, par exemple Serveur web du client"),
    }
    VaultTitlePlaceholderDatabase "vault.title_placeholder.database" {
        en: t("Title, such as Orders database"),
        fr: t("Titre, par exemple Base des commandes"),
    }
    VaultTitlePlaceholderEnv "vault.title_placeholder.env" {
        en: t("Title, such as Shop .env"),
        fr: t("Titre, par exemple .env de la boutique"),
    }
    VaultTitlePlaceholderFile "vault.title_placeholder.file" {
        en: t("Title, such as Client VPN"),
        fr: t("Titre, par exemple VPN du client"),
    }
    VaultTitlePlaceholderNote "vault.title_placeholder.note" {
        en: t("Title, such as Office Wi-Fi"),
        fr: t("Titre, par exemple Wi-Fi du bureau"),
    }
    VaultTitleRequired "vault.title_required" {
        en: t("An entry needs a title."),
        fr: t("Un accès doit avoir un titre."),
    }
    VaultPropKind "vault.prop.kind" {
        en: t("Kind"),
        fr: t("Catégorie"),
    }
    VaultPropUsername "vault.prop.username" {
        en: t("Username"),
        fr: t("Nom d\u{2019}utilisateur"),
    }
    VaultPropSites "vault.prop.sites" {
        en: t("Sites"),
        fr: t("Sites"),
    }
    VaultPropHosts "vault.prop.hosts" {
        en: t("Hosts"),
        fr: t("Hôtes"),
    }
    VaultPropFileType "vault.prop.file_type" {
        en: t("Type"),
        fr: t("Format"),
    }
    VaultPropSubject "vault.prop.subject" {
        en: t("Subject"),
        fr: t("Sujet"),
    }
    VaultPropIssuer "vault.prop.issuer" {
        en: t("Issuer"),
        fr: t("Émetteur"),
    }
    VaultPropSerial "vault.prop.serial" {
        en: t("Serial"),
        fr: t("Numéro de série"),
    }
    VaultPropFingerprint "vault.prop.fingerprint" {
        en: t("Fingerprint"),
        fr: t("Empreinte SHA-256"),
    }
    VaultPropValidFrom "vault.prop.valid_from" {
        en: t("Valid from"),
        fr: t("Valide à partir du"),
    }
    VaultPropValidUntil "vault.prop.valid_until" {
        en: t("Valid until"),
        fr: t("Valide jusqu\u{2019}au"),
    }
    VaultPropKeyId "vault.prop.key_id" {
        en: t("Key or client id"),
        fr: t("ID de clé ou de client"),
    }
    VaultPropTenant "vault.prop.tenant" {
        en: t("Tenant or region"),
        fr: t("Locataire ou région"),
    }
    VaultPropProtocol "vault.prop.protocol" {
        en: t("Protocol"),
        fr: t("Protocole"),
    }
    VaultPropHost "vault.prop.host" {
        en: t("Host"),
        fr: t("Hôte"),
    }
    VaultPropPort "vault.prop.port" {
        en: t("Port"),
        fr: t("Port"),
    }
    VaultPropEngine "vault.prop.engine" {
        en: t("Engine"),
        fr: t("Moteur"),
    }
    VaultPropDatabase "vault.prop.database" {
        en: t("Database"),
        fr: t("Base de données"),
    }
    VaultPropLevel "vault.prop.level" {
        en: t("Level"),
        fr: t("Niveau"),
    }
    VaultPropSshPublic "vault.prop.public_key" {
        en: t("SSH public key"),
        fr: t("Clé publique SSH"),
    }
    VaultAddUsername "vault.add.username" {
        en: t("Username"),
        fr: t("Nom d\u{2019}utilisateur"),
    }
    VaultAddSites "vault.add.sites" {
        en: t("Sites"),
        fr: t("Sites"),
    }
    VaultAddField "vault.add.field" {
        en: t("Field"),
        fr: t("Champ"),
    }
    VaultAddHosts "vault.add.hosts" {
        en: t("Hosts"),
        fr: t("Hôtes"),
    }
    VaultAddKeyId "vault.add.key_id" {
        en: t("Key or client id"),
        fr: t("ID de clé ou de client"),
    }
    VaultAddTenant "vault.add.tenant" {
        en: t("Tenant or region"),
        fr: t("Locataire ou région"),
    }
    VaultAddSshPublic "vault.add.public_key" {
        en: t("SSH public key"),
        fr: t("Clé publique SSH"),
    }
    VaultProtocolOther "vault.protocol.other" {
        en: t("Other"),
        fr: t("Autre"),
    }
    VaultHostPlaceholder "vault.host_placeholder" {
        en: t("db.example.com"),
        fr: t("db.example.com"),
    }
    VaultHostInvalid "vault.host_invalid" {
        en: t("Type a host name or an IP address, such as db.example.com."),
        fr: t("Saisissez un nom d\u{2019}hôte ou une adresse IP, comme db.example.com."),
    }
    VaultPortInvalid "vault.port_invalid" {
        en: t("A port is a number from 1 to 65535."),
        fr: t("Un port est un nombre de 1 à 65535."),
    }
    VaultAddSite "vault.add_site" {
        en: t("Add site"),
        fr: t("Ajouter un site"),
    }
    VaultRemoveSite "vault.remove_site" {
        en: t("Remove site"),
        fr: t("Retirer le site"),
    }
    VaultSitePlaceholder "vault.site_placeholder" {
        en: t("github.com or https://github.com"),
        fr: t("github.com ou https://github.com"),
    }
    VaultSiteInvalid "vault.site_invalid" {
        en: t("Type a host like github.com or an address like https://github.com."),
        fr: t("Saisissez un hôte comme github.com ou une adresse comme https://github.com."),
    }
    VaultMeta "vault.meta" {
        en: t("{id} · Added {date}"),
        fr: t("{id} · Ajouté le {date}"),
    }
    VaultSectionSecrets "vault.section.secrets" {
        en: t("Secrets"),
        fr: t("Secrets"),
    }
    VaultFieldPassword "vault.field.password" {
        en: t("Password"),
        fr: t("Mot de passe"),
    }
    VaultFieldTotp "vault.field.totp" {
        en: t("One-time code"),
        fr: t("Code à usage unique"),
    }
    VaultFieldSecret "vault.field.secret" {
        en: t("Secret"),
        fr: t("Secret"),
    }
    VaultFieldPrivate "vault.field.private_key" {
        en: t("Private key"),
        fr: t("Clé privée"),
    }
    VaultFieldPassphrase "vault.field.passphrase" {
        en: t("Passphrase"),
        fr: t("Phrase secrète de la clé"),
    }
    VaultFieldFile "vault.field.file" {
        en: t("File"),
        fr: t("Fichier"),
    }
    VaultFieldNote "vault.field.note" {
        en: t("Note"),
        fr: t("Note"),
    }
    VaultNotSet "vault.not_set" {
        en: t("Not set"),
        fr: t("Non défini"),
    }
    VaultSetEllipsis "vault.set_ellipsis" {
        en: t("Set\u{2026}"),
        fr: t("Définir\u{2026}"),
    }
    VaultNoteLines "vault.note_lines" {
        en: p("{n} line", "{n} lines"),
        fr: p("{n} ligne", "{n} lignes"),
    }
    VaultFileChoose "vault.file.choose" {
        en: t("Choose file\u{2026}"),
        fr: t("Choisir un fichier\u{2026}"),
    }
    VaultFileSummary "vault.file.summary" {
        en: t("{name} · {size}"),
        fr: t("{name} · {size}"),
    }
    VaultFileReplace "vault.file.replace" {
        en: t("Replace file\u{2026}"),
        fr: t("Remplacer le fichier\u{2026}"),
    }
    VaultFileSaveAs "vault.file.save_as" {
        en: t("Save as\u{2026}"),
        fr: t("Enregistrer sous\u{2026}"),
    }
    VaultFileSavedSealed "vault.file.saved_key" {
        en: t("Saved as {file}. Keep it off this computer: anything running as you, Claude Code included, can read files here."),
        fr: t("Enregistré sous {file}. Gardez-le hors de cet ordinateur\u{a0}: tout ce qui s\u{2019}exécute sous votre compte, Claude Code compris, peut lire les fichiers ici."),
    }
    VaultFileSaveFailed "vault.file.save_failed" {
        en: t("Could not save the file. {reason}"),
        fr: t("Impossible d\u{2019}enregistrer le fichier. {reason}"),
    }
    VaultKeyPaste "vault.key.paste" {
        en: t("Paste key"),
        fr: t("Coller la clé"),
    }
    VaultKeyPasteNone "vault.key.paste_none" {
        en: t("The clipboard holds no private key."),
        fr: t("Le presse-papiers ne contient aucune clé privée."),
    }
    VaultFileTooLarge "vault.file.too_large" {
        en: t("This file is larger than 256 KB, the most the vault keeps."),
        fr: t("Ce fichier dépasse 256 Ko, le maximum qu\u{2019}un accès peut garder."),
    }
    VaultFileTypePemPair "vault.file.type.pem_pair" {
        en: t("Certificate and private key (PEM)"),
        fr: t("Certificat et clé privée (PEM)"),
    }
    VaultFileTypePemCert "vault.file.type.pem_cert" {
        en: t("Certificate (PEM)"),
        fr: t("Certificat (PEM)"),
    }
    VaultFileTypeDer "vault.file.type.der" {
        en: t("Certificate (DER)"),
        fr: t("Certificat (DER)"),
    }
    VaultFileTypePemPrivate "vault.file.type.pem_key" {
        en: t("Private key (PEM)"),
        fr: t("Clé privée (PEM)"),
    }
    VaultFileTypeDerPrivate "vault.file.type.der_key" {
        en: t("Private key (DER)"),
        fr: t("Clé privée (DER)"),
    }
    VaultFileTypeP12 "vault.file.type.p12" {
        en: t("PKCS#12 bundle"),
        fr: t("Conteneur PKCS#12"),
    }
    VaultFileTypeOvpn "vault.file.type.ovpn" {
        en: t("OpenVPN profile"),
        fr: t("Profil OpenVPN"),
    }
    VaultFileTypeWireguard "vault.file.type.wireguard" {
        en: t("WireGuard configuration"),
        fr: t("Configuration WireGuard"),
    }
    VaultFileTypeKubeconfig "vault.file.type.kubeconfig" {
        en: t("Kubernetes config"),
        fr: t("Configuration Kubernetes"),
    }
    VaultFileTypeOther "vault.file.type.other" {
        en: t("File"),
        fr: t("Fichier"),
    }
    VaultFilePasswordTitle "vault.file.password_title" {
        en: t("Password of {file}"),
        fr: t("Mot de passe de {file}"),
    }
    VaultFilePasswordBody "vault.file.password_body" {
        en: t("Acta needs it to read the certificate. It is kept sealed with the file."),
        fr: t("Acta en a besoin pour lire le certificat. Il est gardé scellé avec le fichier."),
    }
    VaultFileOpen "vault.file.open" {
        en: t("Open"),
        fr: t("Ouvrir"),
    }
    VaultFilePasswordWrong "vault.file.password_wrong" {
        en: t("Wrong password for this file."),
        fr: t("Mot de passe incorrect pour ce fichier."),
    }
    VaultFileSourceNotice "vault.file.source_notice" {
        en: t("{file} is still on this computer, readable by anything running as you."),
        fr: t("{file} est toujours sur cet ordinateur, lisible par tout ce qui s\u{2019}exécute sous votre compte."),
    }
    VaultFileKeep "vault.file.keep" {
        en: t("Keep it"),
        fr: t("Le garder"),
    }
    VaultImportKeep "vault.import.keep" {
        en: t("Keep the file"),
        fr: t("Garder le fichier"),
    }
    VaultImportTrash "vault.import.trash" {
        en: t("Move it to the trash"),
        fr: t("Le mettre à la corbeille"),
    }
    VaultImportTrashFailed "vault.import.trash_failed" {
        en: t("The file could not be moved to the trash. Delete it yourself: {path}"),
        fr: t("Le fichier n\u{2019}a pas pu être mis à la corbeille. Supprimez-le vous-même\u{a0}: {path}"),
    }
    VaultCertInDays "vault.cert.in_days" {
        en: p("in {n} day", "in {n} days"),
        fr: p("dans {n} jour", "dans {n} jours"),
    }
    VaultCertToday "vault.cert.today" {
        en: t("today"),
        fr: t("aujourd\u{2019}hui"),
    }
    VaultCertExpiredAgo "vault.cert.expired_ago" {
        en: p("expired {n} day ago", "expired {n} days ago"),
        fr: p("expiré depuis {n} jour", "expiré depuis {n} jours"),
    }
    VaultCertExpiresShort "vault.cert.expires_short" {
        en: t("Expires {date}"),
        fr: t("Expire le {date}"),
    }
    VaultCertExpired "vault.cert.expired" {
        en: t("Expired"),
        fr: t("Expiré"),
    }
    VaultLocked "vault.locked" {
        en: t("Locked"),
        fr: t("Verrouillé"),
    }
    VaultLockedForeign "vault.locked_foreign" {
        en: t("Locked: from a backup"),
        fr: t("Verrouillé\u{a0}: d\u{2019}une sauvegarde"),
    }
    VaultValueDamaged "vault.value_damaged" {
        en: t("Could not be decrypted"),
        fr: t("Déchiffrement impossible"),
    }
    VaultReveal "vault.reveal" {
        en: t("Reveal"),
        fr: t("Afficher"),
    }
    VaultHide "vault.hide" {
        en: t("Hide"),
        fr: t("Masquer"),
    }
    VaultSecondsLeft "vault.seconds_left" {
        en: t("{n} s"),
        fr: t("{n} s"),
    }
    VaultCopy "vault.copy" {
        en: t("Copy"),
        fr: t("Copier"),
    }
    VaultClearsIn "vault.clears_in" {
        en: t("Clears in {n} s"),
        fr: t("Effacement dans {n} s"),
    }
    VaultChangeEllipsis "vault.change_ellipsis" {
        en: t("Change\u{2026}"),
        fr: t("Modifier\u{2026}"),
    }
    VaultGenerateEllipsis "vault.generate_ellipsis" {
        en: t("Generate\u{2026}"),
        fr: t("Générer\u{2026}"),
    }
    VaultClearValue "vault.clear_value" {
        en: t("Clear value"),
        fr: t("Effacer la valeur"),
    }
    VaultRenameField "vault.rename_field" {
        en: t("Rename field\u{2026}"),
        fr: t("Renommer le champ\u{2026}"),
    }
    VaultMakeReadable "vault.make_readable" {
        en: t("Make readable\u{2026}"),
        fr: t("Rendre lisible\u{2026}"),
    }
    VaultMakeSecret "vault.make_secret" {
        en: t("Make secret"),
        fr: t("Rendre secret"),
    }
    VaultDeleteField "vault.delete_field" {
        en: t("Delete field"),
        fr: t("Supprimer le champ"),
    }
    VaultAddSecretField "vault.add_secret_field" {
        en: t("Add a secret field"),
        fr: t("Ajouter un champ secret"),
    }
    VaultAddCustomField "vault.add_custom_field" {
        en: t("Custom field\u{2026}"),
        fr: t("Champ personnalisé\u{2026}"),
    }
    VaultFieldRefTip "vault.field_ref_tip" {
        en: t("Name for Claude Code: {ref}"),
        fr: t("Nom pour Claude Code\u{a0}: {ref}"),
    }
    VaultFieldNameTaken "vault.field_name_taken" {
        en: t("This entry already has a field named {ref}."),
        fr: t("Cet accès a déjà un champ nommé {ref}."),
    }
    VaultFieldNameBuiltin "vault.field_name_builtin" {
        en: t("{ref} is a name Acta keeps for its own fields. Choose another."),
        fr: t("{ref} est un nom qu\u{2019}Acta réserve à ses propres champs. Choisissez-en un autre."),
    }
    VaultEnvAdd "vault.env.add" {
        en: t("Add variable"),
        fr: t("Ajouter une variable"),
    }
    VaultRenameVariable "vault.rename_variable" {
        en: t("Rename variable\u{2026}"),
        fr: t("Renommer la variable\u{2026}"),
    }
    VaultDeleteVariable "vault.delete_variable" {
        en: t("Delete variable"),
        fr: t("Supprimer la variable"),
    }
    VaultGenChars "vault.gen.chars" {
        en: t("Characters"),
        fr: t("Caractères"),
    }
    VaultGenWords "vault.gen.words" {
        en: t("Words"),
        fr: t("Mots"),
    }
    VaultGenLength "vault.gen.length" {
        en: t("Length"),
        fr: t("Longueur"),
    }
    VaultGenSymbols "vault.gen.symbols" {
        en: t("Symbols"),
        fr: t("Symboles"),
    }
    VaultGenSeparator "vault.gen.separator" {
        en: t("Separator"),
        fr: t("Séparateur"),
    }
    VaultGenSpace "vault.gen.space" {
        en: t("Space"),
        fr: t("Espace"),
    }
    VaultGenStrength "vault.gen.strength" {
        en: t("{strength} · about {bits} bits"),
        fr: t("{strength} · environ {bits} bits"),
    }
    VaultGenWeak "vault.gen.weak" {
        en: t("Weak"),
        fr: t("Faible"),
    }
    VaultGenFair "vault.gen.fair" {
        en: t("Fair"),
        fr: t("Moyen"),
    }
    VaultGenStrong "vault.gen.strong" {
        en: t("Strong"),
        fr: t("Solide"),
    }
    VaultGenAnother "vault.gen.another" {
        en: t("Another"),
        fr: t("Autre"),
    }
    VaultGenUse "vault.gen.use" {
        en: t("Use"),
        fr: t("Utiliser"),
    }
    VaultFieldName "vault.field_name" {
        en: t("Name"),
        fr: t("Nom"),
    }
    VaultFieldNamePlaceholder "vault.field_name_placeholder" {
        en: t("Security answer"),
        fr: t("Réponse de sécurité"),
    }
    VaultFieldValue "vault.field_value" {
        en: t("Value"),
        fr: t("Valeur"),
    }
    VaultFieldSecretBox "vault.field_secret" {
        en: t("Secret"),
        fr: t("Secret"),
    }
    VaultFieldAdd "vault.field_add" {
        en: t("Add field"),
        fr: t("Ajouter le champ"),
    }
    VaultFieldAddUnlock "vault.field_add_unlock" {
        en: t("Unlock and add"),
        fr: t("Déverrouiller et ajouter"),
    }
    VaultFieldLimit "vault.field_limit" {
        en: t("20 fields at most."),
        fr: t("20 champs au maximum."),
    }
    VaultUnsealTitle "vault.unseal.title" {
        en: t("Make “{field}” readable?"),
        fr: t("Rendre «\u{202f}{field}\u{202f}» lisible\u{202f}?"),
    }
    VaultUnsealBody "vault.unseal.body" {
        en: t("It will be stored like a title: Claude Code and any program running as you could read it."),
        fr: t("Il sera enregistré comme un titre\u{a0}: Claude Code et tout programme lancé sous votre compte pourraient le lire."),
    }
    VaultUnsealConfirm "vault.unseal.confirm" {
        en: t("Make readable"),
        fr: t("Rendre lisible"),
    }
    VaultSectionVariables "vault.section.variables" {
        en: t("Variables"),
        fr: t("Variables"),
    }
    VaultEnvEmpty "vault.env.empty" {
        en: t("Paste the text of a .env file, or import the file."),
        fr: t("Collez le texte d\u{2019}un fichier .env, ou importez le fichier."),
    }
    VaultEnvPaste "vault.env.paste" {
        en: t("Paste .env"),
        fr: t("Coller un .env"),
    }
    VaultEnvImport "vault.env.import" {
        en: t("Import .env file\u{2026}"),
        fr: t("Importer un fichier .env\u{2026}"),
    }
    VaultEnvDone "vault.env.done" {
        en: p("Added {n} variable.", "Added {n} variables."),
        fr: p("{n} variable ajoutée.", "{n} variables ajoutées."),
    }
    VaultEnvPlainWarning "vault.env.plain_warning" {
        en: t("The file still holds every value in plain text."),
        fr: t("Le fichier contient toujours chaque valeur en clair."),
    }
    VaultEnvPreviewTitle "vault.env.preview_title" {
        en: p("{n} variable read", "{n} variables read"),
        fr: p("{n} variable lue", "{n} variables lues"),
    }
    VaultEnvLength "vault.env.length" {
        en: p("{n} character", "{n} characters"),
        fr: p("{n} caractère", "{n} caractères"),
    }
    VaultEnvEmptyValue "vault.env.empty_value" {
        en: t("empty"),
        fr: t("vide"),
    }
    VaultEnvReplaces "vault.env.replaces" {
        en: t("replaces the current value"),
        fr: t("remplace la valeur actuelle"),
    }
    VaultEnvSkipped "vault.env.skipped" {
        en: p("{n} line is not a variable and is skipped: line {lines}.", "{n} lines are not variables and are skipped: lines {lines}."),
        fr: p("{n} ligne n\u{2019}est pas une variable et est ignorée\u{a0}: ligne {lines}.", "{n} lignes ne sont pas des variables et sont ignorées\u{a0}: lignes {lines}."),
    }
    VaultEnvReserved "vault.env.reserved" {
        en: p("{n} name is kept for the entry\u{2019}s own fields and is skipped: {names}.", "{n} names are kept for the entry\u{2019}s own fields and are skipped: {names}."),
        fr: p("{n} nom est réservé aux champs de l\u{2019}accès et est ignoré\u{a0}: {names}.", "{n} noms sont réservés aux champs de l\u{2019}accès et sont ignorés\u{a0}: {names}."),
    }
    VaultEnvConfirm "vault.env.confirm" {
        en: t("Add variables"),
        fr: t("Ajouter les variables"),
    }
    VaultEnvNone "vault.env.none" {
        en: t("No variables found: lines look like NAME=value."),
        fr: t("Aucune variable trouvée\u{a0}: les lignes ont la forme NOM=valeur."),
    }
    VaultEnvLimit "vault.env.limit" {
        en: t("200 variables at most."),
        fr: t("200 variables au maximum."),
    }
    VaultUnlockRecoveryEllipsis "vault.unlock_recovery_ellipsis" {
        en: t("Unlock with recovery key\u{2026}"),
        fr: t("Déverrouiller avec la clé de récupération\u{2026}"),
    }
    VaultFileNone "vault.file.none" {
        en: t("No file"),
        fr: t("Aucun fichier"),
    }
    VaultShowTyping "vault.show_typing" {
        en: t("Show while typing"),
        fr: t("Afficher pendant la saisie"),
    }
    VaultTotpPlaceholder "vault.totp_placeholder" {
        en: t("otpauth:// link or setup key"),
        fr: t("Lien otpauth:// ou clé de configuration"),
    }
    VaultTotpInvalid "vault.totp_invalid" {
        en: t("Paste the otpauth:// link or the setup key the site shows."),
        fr: t("Collez le lien otpauth:// ou la clé de configuration que le site affiche."),
    }
    VaultTotpLeft "vault.totp_left" {
        en: t("{n} s"),
        fr: t("{n} s"),
    }
    VaultHelp "vault.help" {
        en: t("Claude Code can use the entries you share with it. It never reads their values."),
        fr: t("Claude Code peut utiliser les accès que vous partagez avec lui. Il n\u{2019}en lit jamais les valeurs."),
    }
    VaultHelpProject "vault.help_project" {
        en: t("Claude Code, working on this project, can use the entries you share with it. It never reads their values."),
        fr: t("Claude Code, quand il travaille sur ce projet, peut utiliser les accès que vous partagez avec lui. Il n\u{2019}en lit jamais les valeurs."),
    }
    VaultHelpDetails "vault.help_details" {
        en: t("Acta fills in or sends a value for Claude Code, so Claude Code never receives it. A command you allow it to run does receive it. While the vault is unlocked, a program running as you could read Acta\u{2019}s memory: lock the vault when you step away."),
        fr: t("Acta saisit ou envoie la valeur à la place de Claude Code, qui ne la reçoit donc jamais. Une commande que vous l\u{2019}autorisez à exécuter la reçoit, elle. Tant que les accès sont déverrouillés, un programme lancé sous votre compte pourrait lire la mémoire d\u{2019}Acta\u{a0}: verrouillez les accès quand vous vous absentez."),
    }
    VaultColAccess "vault.col.access" {
        en: t("Claude Code"),
        fr: t("Claude Code"),
    }
    VaultAccessOff "vault.access.off" {
        en: t("Off"),
        fr: t("Désactivé"),
    }
    VaultAccessOn "vault.access.on" {
        en: t("On"),
        fr: t("Activé"),
    }
    VaultAccessTip "vault.access.tip" {
        en: t("Allowed: {uses}"),
        fr: t("Autorisé\u{a0}: {uses}"),
    }
    VaultAccessForeign "vault.access.foreign" {
        en: t("From a backup"),
        fr: t("D\u{2019}une sauvegarde"),
    }
    VaultNoneBody "vault.none.body" {
        en: t("Keep passwords, keys and certificates here, sealed until you unlock the vault. Claude Code can use the ones you share without reading them."),
        fr: t("Gardez ici vos mots de passe, clés et certificats, scellés jusqu\u{2019}à ce que vous déverrouilliez les accès. Claude Code peut utiliser ceux que vous partagez sans les lire."),
    }
    VaultSiteNormalised "vault.site_normalised" {
        en: t("Saved as {site}"),
        fr: t("Enregistré comme {site}"),
    }
    VaultMetaUsed "vault.meta_used" {
        en: t("{id} \u{b7} Added {date} \u{b7} Last used {when}"),
        fr: t("{id} \u{b7} Ajouté le {date} \u{b7} Utilisé {when}"),
    }
    VaultMetaUsedClaude "vault.meta_used_claude" {
        en: t("{id} \u{b7} Added {date} \u{b7} Last used {when} by Claude Code"),
        fr: t("{id} \u{b7} Ajouté le {date} \u{b7} Utilisé {when} par Claude Code"),
    }
    VaultForeignNotice "vault.foreign_notice" {
        en: t("This entry came from another vault\u{2019}s backup. Its secrets wait for that backup\u{2019}s passphrase, recovery key or master password."),
        fr: t("Cet accès vient de la sauvegarde d\u{2019}un autre Acta. Ses secrets attendent la phrase secrète, la clé de récupération ou le mot de passe principal de cette sauvegarde."),
    }
    VaultDecryptFailed "vault.decrypt_failed" {
        en: t("Some values of this entry could not be decrypted. They may be damaged."),
        fr: t("Certaines valeurs de cet accès n\u{2019}ont pas pu être déchiffrées. Elles sont peut-être endommagées."),
    }
    VaultNames "vault.names" {
        en: t("Names for Claude Code: {refs}"),
        fr: t("Noms pour Claude Code\u{a0}: {refs}"),
    }
    VaultEnvCount "vault.env.count" {
        en: p("{n} variable", "{n} variables"),
        fr: p("{n} variable", "{n} variables"),
    }
    VaultSectionAccess "vault.section.access" {
        en: t("Claude Code access"),
        fr: t("Autorisation de Claude Code"),
    }
    VaultAccessLabel "vault.access.label" {
        en: t("Access"),
        fr: t("Autorisation"),
    }
    VaultAccessOffHint "vault.access.off_hint" {
        en: t("Claude Code does not know this entry exists."),
        fr: t("Claude Code ne sait pas que cet accès existe."),
    }
    VaultAccessOnHint "vault.access.on_hint" {
        en: t("Sessions working on {level} or below can ask to use it. Claude Code never receives the value."),
        fr: t("Les sessions qui travaillent sur {level} ou en dessous peuvent demander à l\u{2019}utiliser. Claude Code ne reçoit jamais la valeur."),
    }
    VaultAccessOnHintAll "vault.access.on_hint_all" {
        en: t("Every Claude Code session can ask to use it. Claude Code never receives the value."),
        fr: t("Toute session Claude Code peut demander à l\u{2019}utiliser. Claude Code ne reçoit jamais la valeur."),
    }
    VaultUsesLabel "vault.uses.label" {
        en: t("Allowed uses"),
        fr: t("Utilisations autorisées"),
    }
    VaultUsesNoneHint "vault.uses.none_hint" {
        en: t("Claude Code sees this entry but cannot use it yet."),
        fr: t("Claude Code voit cet accès mais ne peut pas encore l\u{2019}utiliser."),
    }
    VaultUseSignin "vault.use.signin" {
        en: t("Sign in on its sites in Acta\u{2019}s browser"),
        fr: t("Se connecter à ses sites dans le navigateur d\u{2019}Acta"),
    }
    VaultUseSigninNeeds "vault.use.signin_needs" {
        en: t("Add a site and a password first."),
        fr: t("Ajoutez d\u{2019}abord un site et un mot de passe."),
    }
    VaultUseHttp "vault.use.http" {
        en: t("Send HTTPS requests to its hosts"),
        fr: t("Envoyer des requêtes HTTPS à ses hôtes"),
    }
    VaultUseHttpCert "vault.use.http_cert" {
        en: t("Send HTTPS requests to its hosts with this certificate"),
        fr: t("Envoyer des requêtes HTTPS à ses hôtes avec ce certificat"),
    }
    VaultUseHttpNeeds "vault.use.http_needs" {
        en: t("Add a host and a secret first."),
        fr: t("Ajoutez d\u{2019}abord un hôte et un secret."),
    }
    VaultUseHttpCertNeeds "vault.use.http_cert_needs" {
        en: t("Add a host first. The file must hold the private key."),
        fr: t("Ajoutez d\u{2019}abord un hôte. Le fichier doit contenir la clé privée."),
    }
    VaultKindHintServer "vault.kind_hint.server" {
        en: t("Acta does not open SSH or remote desktop sessions for Claude Code yet: a command receives the values. Acta asks you every time, showing the exact command."),
        fr: t("Acta n\u{2019}ouvre pas encore de session SSH ou de bureau à distance pour Claude Code\u{a0}: une commande reçoit les valeurs. Acta vous le demande à chaque fois, en montrant la commande exacte."),
    }
    VaultKindHintDatabase "vault.kind_hint.database" {
        en: t("The command receives DATABASE_URL, DB_HOST, DB_PORT, DB_NAME, DB_USER and DB_PASSWORD, which Acta builds from these fields. Acta asks you every time, showing the exact command."),
        fr: t("La commande reçoit DATABASE_URL, DB_HOST, DB_PORT, DB_NAME, DB_USER et DB_PASSWORD, construites par Acta à partir de ces champs. Acta vous le demande à chaque fois, en montrant la commande exacte."),
    }
    VaultKindHintEnv "vault.kind_hint.env" {
        en: t("The command receives every variable of this entry. Acta asks you every time, showing the exact command."),
        fr: t("La commande reçoit toutes les variables de cet accès. Acta vous le demande à chaque fois, en montrant la commande exacte."),
    }
    VaultKindHintNote "vault.kind_hint.note" {
        en: t("Claude Code cannot use a secret note: it is for you to read."),
        fr: t("Claude Code ne peut pas utiliser une note secrète\u{a0}: elle n\u{2019}est lisible que par vous."),
    }
    VaultUseRun "vault.use.run" {
        en: t("Run a command with it"),
        fr: t("L\u{2019}utiliser dans une commande"),
    }
    VaultUseRunHint "vault.use.run_hint" {
        en: t("The command receives the value. Acta asks you every time, showing the exact command."),
        fr: t("La commande reçoit la valeur. Acta vous le demande à chaque fois, en montrant la commande exacte."),
    }
    VaultUseShortSignin "vault.use.short.signin" {
        en: t("sign in"),
        fr: t("connexion"),
    }
    VaultUseShortHttp "vault.use.short.http" {
        en: t("HTTPS requests"),
        fr: t("requêtes HTTPS"),
    }
    VaultUseShortRun "vault.use.short.run" {
        en: t("commands"),
        fr: t("commandes"),
    }
    VaultHosts "vault.hosts" {
        en: t("Hosts: {hosts}"),
        fr: t("Hôtes\u{a0}: {hosts}"),
    }
    VaultHostsSame "vault.hosts_same" {
        en: t("Same as its sites"),
        fr: t("Les mêmes que ses sites"),
    }
    VaultHostsReset "vault.hosts_reset" {
        en: t("Use its sites"),
        fr: t("Utiliser ses sites"),
    }
    VaultHostHttpsOnly "vault.host_https_only" {
        en: t("Requests go over HTTPS only. Type a host like api.github.com."),
        fr: t("Les requêtes passent uniquement par HTTPS. Saisissez un hôte comme api.github.com."),
    }
    VaultAskLabel "vault.ask.label" {
        en: t("Ask"),
        fr: t("Demander"),
    }
    VaultAskEach "vault.ask.each" {
        en: t("Each time"),
        fr: t("À chaque fois"),
    }
    VaultAskSession "vault.ask.session" {
        en: t("Once per session"),
        fr: t("Une fois par session"),
    }
    VaultAskHint "vault.ask.hint" {
        en: t("Once per session: Allow for this session covers the rest of that session, until the vault locks."),
        fr: t("Une fois par session\u{a0}: «\u{202f}Autoriser pour cette session\u{202f}» vaut pour le reste de la session, jusqu\u{2019}au verrouillage des accès."),
    }
    VaultAskRunAlways "vault.ask.run_always" {
        en: t("Running a command always asks."),
        fr: t("Une commande demande toujours votre accord."),
    }
    VaultAllowedNow "vault.allowed_now" {
        en: t("{session} on {record}: {use}, for this session"),
        fr: t("{session} sur {record}\u{a0}: {use}, pour cette session"),
    }
    VaultRevoke "vault.revoke" {
        en: t("Revoke"),
        fr: t("Révoquer"),
    }
    VaultSectionActivity "vault.section.activity" {
        en: t("Activity"),
        fr: t("Activité"),
    }
    VaultActSignin "vault.act.signin" {
        en: t("Sign in to {site}"),
        fr: t("Connexion à {site}"),
    }
    VaultActLine "vault.act.line" {
        en: t("{outcome} \u{b7} {session} on {record} \u{b7} {when}"),
        fr: t("{outcome} \u{b7} {session} sur {record} \u{b7} {when}"),
    }
    VaultActAccessOn "vault.act.access_on" {
        en: t("{author} turned Claude Code access on \u{b7} {when}"),
        fr: t("{author} a activé l\u{2019}autorisation de Claude Code \u{b7} {when}"),
    }
    VaultActAccessOff "vault.act.access_off" {
        en: t("{author} turned Claude Code access off \u{b7} {when}"),
        fr: t("{author} a désactivé l\u{2019}autorisation de Claude Code \u{b7} {when}"),
    }
    VaultActUsesChanged "vault.act.uses_changed" {
        en: t("{author} changed what Claude Code may do \u{b7} {when}"),
        fr: t("{author} a modifié ce que Claude Code peut faire \u{b7} {when}"),
    }
    VaultActAskChanged "vault.act.ask_changed" {
        en: t("{author} changed when Claude Code must ask \u{b7} {when}"),
        fr: t("{author} a modifié quand Claude Code doit demander \u{b7} {when}"),
    }
    VaultActHostsChanged "vault.act.hosts_changed" {
        en: t("{author} changed the hosts Claude Code may call \u{b7} {when}"),
        fr: t("{author} a modifié les hôtes que Claude Code peut appeler \u{b7} {when}"),
    }
    VaultActEmpty "vault.act.empty" {
        en: t("Claude Code has not asked to use this entry."),
        fr: t("Claude Code n\u{2019}a pas demandé à utiliser cet accès."),
    }
    VaultOutAllowed "vault.out.allowed" {
        en: t("Allowed"),
        fr: t("Autorisé"),
    }
    VaultOutSession "vault.out.session" {
        en: t("Allowed for the session"),
        fr: t("Autorisé pour la session"),
    }
    VaultOutBySession "vault.out.by_session" {
        en: t("Allowed by an earlier answer"),
        fr: t("Autorisé par une réponse précédente"),
    }
    VaultOutDenied "vault.out.denied" {
        en: t("Denied"),
        fr: t("Refusé"),
    }
    VaultOutTimedOut "vault.out.timed_out" {
        en: t("Timed out"),
        fr: t("Délai dépassé"),
    }
    VaultOutCancelled "vault.out.cancelled" {
        en: t("Cancelled: the session ended"),
        fr: t("Annulé\u{a0}: la session s\u{2019}est terminée"),
    }
    VaultOutWrongSite "vault.out.wrong_site" {
        en: t("Refused: the page is not one of its sites"),
        fr: t("Refusé\u{a0}: la page n\u{2019}est pas l\u{2019}un de ses sites"),
    }
    VaultUnlockForRequest "vault.unlock.for_request" {
        en: t("{session} on {record} is waiting to {use_phrase} with {title} ({id})."),
        fr: t("{session} sur {record} attend de pouvoir {use_phrase} avec {title} ({id})."),
    }
    VaultUsePhraseSignin "vault.use_phrase.signin" {
        en: t("sign in to {site}"),
        fr: t("se connecter à {site}"),
    }
    VaultStatusAsking "vault.status.asking" {
        en: t("Vault: Claude Code is asking"),
        fr: t("Accès\u{a0}: Claude Code demande"),
    }
    VaultStatusRequests "vault.status.requests" {
        en: p("Vault: {n} request", "Vault: {n} requests"),
        fr: p("Accès\u{a0}: {n} demande", "Accès\u{a0}: {n} demandes"),
    }
    VaultReqSignin "vault.req.signin" {
        en: t("{session} on {record} wants to sign in to {site} with {title} ({id})."),
        fr: t("{session} sur {record} veut se connecter à {site} avec {title} ({id})."),
    }
    VaultReqSigninDetail "vault.req.signin_detail" {
        en: t("In {browser} \u{b7} this sign-in: {fields}, for 2 minutes"),
        fr: t("Dans {browser} \u{b7} cette connexion\u{a0}: {fields}, pendant 2 minutes"),
    }
    VaultReqFieldUsername "vault.req.field.username" {
        en: t("username"),
        fr: t("nom d\u{2019}utilisateur"),
    }
    VaultReqFieldPassword "vault.req.field.password" {
        en: t("password"),
        fr: t("mot de passe"),
    }
    VaultReqFieldTotp "vault.req.field.totp" {
        en: t("one-time code"),
        fr: t("code à usage unique"),
    }
    VaultReqLeft "vault.req.left" {
        en: t("{m_ss}"),
        fr: t("{m_ss}"),
    }
    VaultReqLeftTip "vault.req.left_tip" {
        en: t("Claude Code waits up to 2 minutes, then is told no."),
        fr: t("Claude Code attend jusqu\u{2019}à 2 minutes, puis reçoit un refus."),
    }
    VaultReqMore "vault.req.more" {
        en: p("{n} more waiting", "{n} more waiting"),
        fr: p("{n} autre en attente", "{n} autres en attente"),
    }
    VaultReqMoreTip "vault.req.more_tip" {
        en: t("Requests are answered oldest first."),
        fr: t("Les demandes sont traitées de la plus ancienne à la plus récente."),
    }
    VaultReqUnlockFirst "vault.req.unlock_first" {
        en: t("Unlock the vault to answer."),
        fr: t("Déverrouillez les accès pour répondre."),
    }
    VaultReqTimedOut "vault.req.timed_out" {
        en: t("{session} on {record} stopped waiting to {use_phrase}. It was told no."),
        fr: t("{session} sur {record} a cessé d\u{2019}attendre pour {use_phrase}. Il a reçu un refus."),
    }
    VaultAllow "vault.allow" {
        en: t("Allow"),
        fr: t("Autoriser"),
    }
    VaultAllowSession "vault.allow_session" {
        en: t("Allow for this session"),
        fr: t("Autoriser pour cette session"),
    }
    VaultDeny "vault.deny" {
        en: t("Deny"),
        fr: t("Refuser"),
    }
    VaultPresence "vault.presence" {
        en: t("asks to use the vault"),
        fr: t("demande à utiliser un accès"),
    }
    VaultBadge "vault.badge" {
        en: t("Claude Code is waiting for the vault"),
        fr: t("Claude Code attend un accès"),
    }
    VaultSaveFailed "vault.save_failed" {
        en: t("Could not save the vault entry. {reason}"),
        fr: t("Impossible d\u{2019}enregistrer l\u{2019}accès. {reason}"),
    }
    VaultSaveSecretFailed "vault.save_secret_failed" {
        en: t("Could not save the password. Type it again."),
        fr: t("Impossible d\u{2019}enregistrer le mot de passe. Saisissez-le à nouveau."),
    }
    CmdVaultAccessOn "cmd.vault_access_on" {
        en: t("Claude Code access: On"),
        fr: t("Autorisation de Claude Code\u{a0}: activée"),
    }
    CmdVaultAccessOff "cmd.vault_access_off" {
        en: t("Claude Code access: Off"),
        fr: t("Autorisation de Claude Code\u{a0}: désactivée"),
    }
    CmdVaultRequestShow "cmd.vault_request_show" {
        en: t("Show vault request"),
        fr: t("Afficher la demande d\u{2019}accès"),
    }
    CmdVaultRequestAllow "cmd.vault_request_allow" {
        en: t("Allow vault request"),
        fr: t("Autoriser la demande d\u{2019}accès"),
    }
    CmdVaultRequestAllowSession "cmd.vault_request_allow_session" {
        en: t("Allow vault request for this session"),
        fr: t("Autoriser la demande d\u{2019}accès pour cette session"),
    }
    CmdVaultRequestDeny "cmd.vault_request_deny" {
        en: t("Deny vault request"),
        fr: t("Refuser la demande d\u{2019}accès"),
    }
    VaultOutRefused "vault.out.refused" {
        en: t("Refused: the request did not match the entry"),
        fr: t("Refusé\u{a0}: la demande ne correspondait pas à l\u{2019}accès"),
    }
    VaultOutFailed "vault.out.failed" {
        en: t("Failed"),
        fr: t("Échec"),
    }
    VaultOutUnconfirmed "vault.out.unconfirmed" {
        en: t("Allowed, not confirmed: the field may not hold the value"),
        fr: t("Autorisé, non confirmé\u{a0}: le champ ne contient peut-être pas la valeur"),
    }
}
