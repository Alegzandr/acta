# Acta design: copy catalogue

Part of the Acta design system, written for the GPUI app (before 2026-12-24). It says what each part does. How it looks and how pages are laid out is in [DESIGN.md](../../DESIGN.md) and [electron.md](electron.md), which win. The index, with the direction and the principles, is [gpui.md](gpui.md). Section numbers are shared across all parts.

> The strings the app reads are in `src/shared/i18n/en.json` and `fr.json`. This list was their source in the GPUI app and is no longer kept in step: change a text there, not here. Only the gallery of `src/renderer/design/` still reads it.

## 10. Languages (continued)

### 10.4 Copy catalogue

The authoritative text of every string the design system defines. Sections 4 to 8 quote the English; code refers to the key. `{name}` is a placeholder; `{when}`, `{when_short}`, `{date}` and `{datetime}` are the time forms of 10.2, and the French long form brings its own preposition ("Modifié le 12 nov. 2026", "Modifié mardi à 14:05"). A cell with two forms gives "one · other", chosen by `{n}` unless the cell says otherwise. Keys ending in `.document` and `.memory` are the per-kind variants French agreement needs. Rows marked (W), (M), (L) apply to Windows, macOS, Linux.

| Key | English | French |
|---|---|---|
| `common.cancel` | Cancel | Annuler |
| `common.close` | Close | Fermer |
| `common.undo` | Undo | Annuler |
| `common.retry` | Retry | Réessayer |
| `common.try_again` | Try again | Réessayer |
| `common.edit` | Edit | Modifier |
| `common.pair` | {label}: {value} | {label} : {value} |
| `common.delete` | Delete | Supprimer |
| `common.restore` | Restore | Restaurer |
| `common.dismiss` | Dismiss | Ignorer |
| `common.got_it` | Got it | Compris |
| `common.copied` | Copied | Copié |
| `common.save` | Save | Enregistrer |
| `common.open` | Open | Ouvrir |
| `common.move` | Move | Déplacer |
| `common.history` | History | Historique |
| `common.details` | Details | Détails |
| `common.none` | None | Aucun |
| `common.search` | Search | Rechercher |
| `common.clear` | Clear | Effacer |
| `common.opening` | Opening... | Ouverture... |
| `page.load_failed` | Could not open this page | Impossible d'ouvrir cette page |
| `page.load_failed_body` | Acta could not read it from its database. Try again; if it keeps failing, Show the log says why. | Acta n'a pas pu la lire dans sa base de données. Réessayez ; si l'échec persiste, Afficher le journal en donne la raison. |
| `common.checking` | Checking... | Vérification... |
| `common.show_all` | Show all | Tout afficher |
| `common.show_all_n` | Show all {n} | Tout afficher ({n}) |
| `common.by` | {when} by {author} | {when} par {author} |
| `time.now` | just now | à l'instant |
| `time.minutes` | {n} min ago | il y a {n} min |
| `time.hours` | {n} h ago | il y a {n} h |
| `time.yesterday` | yesterday {time} | hier à {time} |
| `time.weekday` | {weekday} {time} | {weekday} à {time} (full weekday name) |
| `time.date` | {date} | le {date} |
| `time.datetime` | {date}, {time} | {date} à {time} |
| `time.today` | today, {time} | aujourd'hui à {time} |
| `time.today_word` | today | aujourd'hui |
| `time.days` | {n} day ago · {n} days ago | il y a {n} jour · il y a {n} jours |
| `time.short.yesterday` | Yesterday | Hier |
| `count.projects` | {n} project · {n} projects | {n} projet · {n} projets |
| `count.topics` | {n} topic · {n} topics | {n} sujet · {n} sujets |
| `count.items` | {n} item · {n} items | {n} élément · {n} éléments |
| `count.notes` | {n} note · {n} notes | {n} note · {n} notes |
| `count.documents` | {n} document · {n} documents | {n} document · {n} documents |
| `count.memories` | {n} memory · {n} memories | {n} mémoire · {n} mémoires |
| `count.files` | {n} file · {n} files | {n} fichier · {n} fichiers |
| `count.contacts` | {n} contact · {n} contacts | {n} contact · {n} contacts |
| `count.records` | {n} record · {n} records | {n} élément · {n} éléments |
| `count.epics` | {n} epic · {n} epics | {n} epic · {n} epics |
| `count.questions` | {n} question · {n} questions | {n} question · {n} questions |
| `count.vault_entries` | {n} vault entry · {n} vault entries | {n} accès · {n} accès |
| `tree.inbox` | Inbox | Boîte de réception |
| `tree.knowledge` | Knowledge | Connaissances |
| `tree.trash` | Trash | Corbeille |
| `tree.settings` | Settings | Paramètres |
| `tree.closed` | {n} closed | {n} clos |
| `tree.no_epic` | No epic | Sans epic |
| `tree.rename` | Rename | Renommer |
| `tree.set_status` | Set status | Changer le statut |
| `tree.move_epic` | Move to epic | Déplacer vers un epic |
| `tree.unread` | New changes by Claude Code | Nouvelles modifications de Claude Code |
| `tree.empty` | No projects yet. | Aucun projet pour l'instant. |
| `tree.collapse_all` | Collapse all | Tout replier |
| `status.draft` | Draft | Brouillon |
| `status.planned` | Planned | Prévu |
| `status.active` | Active | En cours |
| `status.blocked` | Blocked | Bloqué |
| `status.done` | Done | Terminé |
| `status.dropped` | Dropped | Abandonné |
| `event.status` | {author} set status to {status} | {author} a passé le statut à « {status} » |
| `event.due_set` | {author} set the due date to {date} | {author} a fixé l'échéance au {date} |
| `event.due_cleared` | {author} cleared the due date | {author} a supprimé l'échéance |
| `event.report_set` | {author} noted to report to {name} | {author} a noté de rapporter à : {name} |
| `event.reported` | {author} marked it reported to {name} | {author} l'a marqué comme rapporté à : {name} |
| `event.report_unmarked` | {author} marked it not reported | {author} l'a marqué comme non rapporté |
| `event.report_cleared` | {author} removed Report to | {author} a retiré « À rapporter à » |
| `prop.status` | Status | Statut |
| `prop.epic` | Epic | Epic |
| `prop.folders` | Folders | Dossiers |
| `prop.progress` | Progress | Avancement |
| `prop.kind` | Kind | Nature |
| `prop.level` | Level | Niveau |
| `prop.due` | Due | Échéance |
| `prop.report_to` | Report to | À rapporter à |
| `prop.add_due` | Due date | Échéance |
| `prop.add_report_to` | Report to | À rapporter à |
| `meta.record` | {id} · Updated {when} by {author} | {id} · Modifié {when} par {author} |
| `meta.updated` | Updated {when} by {author} | Modifié {when} par {author} |
| `meta.copy_id` | Copy id | Copier l'identifiant |
| `due.none` | None | Aucune |
| `due.today` | Today | Aujourd'hui |
| `due.tomorrow` | Tomorrow | Demain |
| `due.in_days` | In {n} day · In {n} days | Dans {n} jour · Dans {n} jours |
| `due.overdue` | Overdue by {n} day · Overdue by {n} days | En retard de {n} jour · En retard de {n} jours |
| `due.tip.today` | Due today | Échéance aujourd'hui |
| `due.tip.tomorrow` | Due tomorrow | Échéance demain |
| `due.tip.in_days` | Due {date}, in {n} day · Due {date}, in {n} days | Échéance le {date}, dans {n} jour · Échéance le {date}, dans {n} jours |
| `due.tip.overdue` | Overdue by {n} day, due {date} · Overdue by {n} days, due {date} | En retard de {n} jour, échéance le {date} · En retard de {n} jours, échéance le {date} |
| `due.tip.date` | Due {date} | Échéance le {date} |
| `due.picker.placeholder` | fri, in 3d, 15/12, 2026-12-15 | ven., dans 3 j, 15/12, 2026-12-15 |
| `due.picker.invalid` | Not a date. Try fri, in 3d, 15/12 or 2026-12-15. | Date non reconnue. Essayez ven., dans 3 j, 15/12 ou 2026-12-15. |
| `due.picker.range` | Choose a date between 2000 and 2099. | Choisissez une date entre 2000 et 2099. |
| `due.picker.none` | No due date | Aucune échéance |
| `due.picker.prev` | Previous month | Mois précédent |
| `due.picker.next` | Next month | Mois suivant |
| `prop.progress.value` | {done} of {total} topic done · {done} of {total} topics done (form chosen by {total}) | {done} sujet terminé sur {total} · {done} sujets terminés sur {total} (form chosen by {done}) |
| `progress.none` | No topics yet | Aucun sujet |
| `kind.document` | Document | Document |
| `kind.memory` | Memory | Mémoire |
| `level.project` | Project {name} | Projet {name} |
| `level.epic` | Epic {name} | Epic {name} |
| `level.topic` | Topic {name} | Sujet {name} |
| `section.state` | Current state | État actuel |
| `section.description` | Description | Description |
| `section.questions` | Questions | Questions |
| `section.knowledge` | Knowledge | Connaissances |
| `overview.title` | Overview | Vue d'ensemble |
| `overview.clear` | Nothing needs attention. | Rien ne demande votre attention. |
| `overview.more` | More | Plus |
| `overview.less` | Less | Moins |
| `overview.attention` | Needs attention | À traiter |
| `overview.blocked` | {n} blocked topic · {n} blocked topics | {n} sujet bloqué · {n} sujets bloqués |
| `overview.overdue` | {n} overdue topic · {n} overdue topics | {n} sujet en retard · {n} sujets en retard |
| `overview.idle` | {n} active topic idle for 7 days or more · {n} active topics idle for 7 days or more | {n} sujet en cours inactif depuis 7 jours ou plus · {n} sujets en cours inactifs depuis 7 jours ou plus |
| `overview.inbox` | {n} note in the inbox for {days} days · {n} notes in the inbox, oldest {days} days | {n} note dans la boîte de réception depuis {days} jours · {n} notes dans la boîte de réception, la plus ancienne depuis {days} jours |
| `overview.week` | Last 7 days | 7 derniers jours |
| `overview.week.done` | {n} topic done · {n} topics done | {n} sujet terminé · {n} sujets terminés |
| `overview.week.decisions` | {n} decision · {n} decisions | {n} décision · {n} décisions |
| `overview.week.new` | {n} new topic · {n} new topics | {n} nouveau sujet · {n} nouveaux sujets |
| `overview.week.none` | Nothing done, decided or opened this week. Last activity {when}. | Rien de terminé, décidé ni ouvert cette semaine. Dernière activité {when}. |
| `overview.epics` | Epics | Epics |
| `overview.epics.more` | {n} more epic · {n} more epics | {n} autre epic · {n} autres epics |
| `overview.epics.complete` | {n} complete epic · {n} complete epics | {n} epic terminé · {n} epics terminés |
| `overview.to_check` | {n} memory to check · {n} memories to check | {n} mémoire à vérifier · {n} mémoires à vérifier |
| `overview.questions_late` | {n} question past its answer date · {n} questions past their answer date | {n} question dont la date de réponse est passée · {n} questions dont la date de réponse est passée |
| `section.timeline` | Timeline | Journal |
| `resume.sessions_skipped` | Claude Code sessions were not restarted: Acta stopped while restarting them last time. | Les sessions Claude Code n’ont pas été relancées : Acta s’est arrêté pendant leur relance la dernière fois. |
| `section.topics` | Topics | Sujets |
| `section.fold` | Collapse {section} | Replier « {section} » |
| `section.unfold` | Expand {section} | Déplier « {section} » |
| `section.count.entries` | {n} entry · {n} entries | {n} entrée · {n} entrées |
| `state.updated` | Updated {when} by {author} | Modifié {when} par {author} |
| `state.empty` | Claude Code writes where this stands as it works. | Claude Code indique ici où en est le travail, au fil de l'avancement. |
| `timeline.all` | All | Tout |
| `entry.progress` | Progress | Avancement |
| `entry.decision` | Decision | Décision |
| `entry.decisions` | Decisions | Décisions |
| `entry.discussion` | Discussion | Discussion |
| `composer.hint` | {keys} to save | {keys} pour enregistrer |
| `capture.answer_chip` | Answer to {id} | Réponse à {id} |
| `capture.answer_to` | Answer to: {text} | Réponse à : {text} |
| `timeline.new` | {n} new entry · {n} new entries | {n} nouvelle entrée · {n} nouvelles entrées |
| `timeline.empty` | No entries yet. Claude Code logs progress here as it works. | Aucune entrée pour l'instant. Claude Code consigne ici l'avancement au fil du travail. |
| `entry.copy_markdown` | Copy as Markdown | Copier en Markdown |
| `entry.change_type` | Change type | Changer le type |
| `entry.edited` | edited | modifiée |
| `entry.edited_by` | edited by {name} | modifiée par {name} |
| `conflict.notice` | Claude Code changed this while you were editing. | Claude Code a modifié ceci pendant que vous écriviez. |
| `conflict.theirs` | Show theirs | Voir sa version |
| `conflict.mine` | Keep mine | Garder la mienne |
| `deleted.notice` | This topic was deleted by Claude Code. | Ce sujet a été supprimé par Claude Code. |
| `deleted.restore` | Restore | Restaurer |
| `topic.new` | New topic | Nouveau sujet |
| `topic.needs_title` | A topic needs a title. | Un sujet doit avoir un titre. |
| `topic.deleted` | Topic deleted. | Sujet supprimé. |
| `author.you` | You | Vous |
| `kb.deleted` | Deleted from knowledge. | Supprimé des connaissances. |
| `note.deleted` | Note deleted. | Note supprimée. |
| `entry.deleted` | Entry deleted. | Entrée supprimée. |
| `epic.deleted` | Epic deleted. | Epic supprimé. |
| `project.deleted` | Project deleted. | Projet supprimé. |
| `topic.restored` | Topic restored. | Sujet restauré. |
| `topic.empty_project` | Capture a note, or create a topic. | Saisissez une note ou créez un sujet. |
| `topic.empty.heading` | No topics yet | Aucun sujet pour l'instant |
| `error.save_entry` | Could not save the entry. The database is locked by another process. | Impossible d'enregistrer l'entrée. La base de données est verrouillée par un autre processus. |
| `error.save` | Could not save the change. Try again. | Impossible d'enregistrer la modification. Réessayez. |
| `error.save_full` | Could not save the change: the disk is full. | Impossible d'enregistrer la modification : le disque est plein. |
| `undo.changed` | Not undone: it was changed since. | Non annulé : cela a été modifié depuis. |
| `redo.changed` | Not redone: it was changed since. | Non rétabli : cela a été modifié depuis. |
| `table.count` | {n} topic · {n} topics | {n} sujet · {n} sujets |
| `table.filter.open` | Open | Ouverts |
| `table.filter.all` | All | Tous |
| `table.filter.closed` | Closed | Clos |
| `table.title` | Title | Titre |
| `table.entries` | Entries | Entrées |
| `table.updated` | Updated | Modifié |
| `table.reset` | Reset order | Rétablir l'ordre |
| `table.due` | Due | Échéance |
| `table.questions` | Questions | Questions |
| `table.questions_tip` | {n} open question · {n} open questions | {n} question en suspens · {n} questions en suspens |
| `table.questions_tip_overdue` | 1 open question, overdue · {n} open questions, {late} overdue | 1 question en suspens, en retard · {n} questions en suspens, dont {late} en retard |
| `table.report_to` | Report to | À rapporter à |
| `table.filter.overdue` | Overdue | En retard |
| `table.filter.week` | Next 7 days | 7 prochains jours |
| `filter.blocked` | Blocked | Bloqués |
| `filter.idle` | No activity for 7 days | Sans activité depuis 7 jours |
| `filter.done_week` | Done in the last 7 days | Terminés ces 7 derniers jours |
| `filter.decided_week` | Decided in the last 7 days | Décidés ces 7 derniers jours |
| `filter.created_week` | Created in the last 7 days | Créés ces 7 derniers jours |
| `filter.to_check` | To check | À vérifier |
| `filter.inactive` | Superseded and retired | Remplacés et obsolètes |
| `filter.clear` | Clear filter | Effacer le filtre |
| `table.group_progress` | {done} of {total} done | {done} sur {total} terminé · {done} sur {total} terminés (form chosen by {done}) |
| `inbox.count` | {n} note · {n} notes | {n} note · {n} notes |
| `inbox.placeholder` | Note for {project} | Note pour {project} |
| `inbox.add` | Add | Ajouter |
| `inbox.filter.open` | Open | À traiter |
| `inbox.filter.filed` | Filed | Classées |
| `inbox.file` | File with Claude Code | Classer avec Claude Code |
| `inbox.filed_as` | Filed as | Classée dans |
| `inbox.dismissed` | Dismissed | Écartée |
| `inbox.by_claude` | by Claude Code | par Claude Code |
| `inbox.make_topic` | Make topic | Créer un sujet |
| `inbox.file_to` | File... | Classer... |
| `inbox.pick.new_epic` | New epic | Nouvel epic |
| `inbox.pick.in_epic` | New topic in {path} | Nouveau sujet dans {path} |
| `inbox.pick.as_entry` | Entry in {path} | Entrée dans {path} |
| `file.as_question` | Question for {path} | Question pour {path} |
| `file.as_answer` | Answer to {id} | Réponse à {id} |
| `inbox.answers` | answers {id} | répond à {id} |
| `inbox.answered` | Answered {id} | A répondu à {id} |
| `inbox.asked` | Asked {id} | Question {id} posée |
| `inbox.empty` | Inbox is empty. Captured notes wait here until they are filed. | La boîte de réception est vide. Les notes saisies attendent ici d'être classées. |
| `inbox.filed_empty` | No filed notes yet. | Aucune note classée pour l'instant. |
| `attach.button` | Attach files... | Joindre des fichiers... |
| `attach.drop` | Drop to attach | Déposer pour joindre |
| `attach.adding` | Adding... {percent} | Ajout... {percent} |
| `attach.pasted_name` | Pasted image {date} {time}.png | Image collée {date} {time}.png |
| `attach.too_large` | {name} is {size}; the limit is 25 MB per file. | {name} pèse {size} ; la limite est de 25 Mo par fichier. |
| `attach.too_many` | 20 files is the most a note, an entry or a description can hold. | Une note, une entrée ou une description contient 20 fichiers au plus. |
| `attach.read_failed` | Could not read {name}. It may have moved or be in use. | Impossible de lire {name}. Il a peut-être été déplacé, ou il est utilisé. |
| `attach.large_notice` | Files over 10 MB are also kept in every snapshot. | Les fichiers de plus de 10 Mo sont aussi conservés dans chaque instantané. |
| `attach.count` | {n} file · {n} files | {n} fichier · {n} fichiers |
| `attach.view` | View | Afficher |
| `attach.save_as` | Save as... | Enregistrer sous... |
| `attach.saved` | Saved to {folder}. | Enregistré dans {folder}. |
| `attach.show_in_folder` | Show in folder | Afficher dans le dossier |
| `attach.save_failed` | Could not save {name}. {reason} | Impossible d'enregistrer {name}. {reason} |
| `attach.remove` | Remove | Retirer |
| `attach.removed` | File removed. | Fichier retiré. |
| `attach.restored` | File restored. | Fichier restauré. |
| `attach.moved_to` | Moved to {id} | Déplacés vers {id} |
| `attach.position` | {i} of {n} | {i} sur {n} |
| `attach.prev` | Previous file | Fichier précédent |
| `attach.next` | Next file | Fichier suivant |
| `attach.fit` | Fit | Ajuster |
| `attach.actual` | Actual size | Taille réelle |
| `attach.truncated` | First 1 MB shown. Save the file to see all of it. | Premier Mo affiché. Enregistrez le fichier pour le voir en entier. |
| `attach.gone` | The file was removed while the editor was open; add it again. | Le fichier a été retiré pendant que l'éditeur était ouvert ; ajoutez-le de nouveau. |
| `attach.open` | Open in another app | Ouvrir dans une autre application |
| `attach.open_title` | Open in another app? | Ouvrir dans une autre application ? |
| `attach.open_notice` | Acta keeps a decrypted copy while the other app has it open, saves your changes back and then deletes it. | Acta garde une copie déchiffrée tant que l'autre application l'utilise, enregistre vos modifications dans Acta, puis la supprime. |
| `attach.open_program` | {name} would run as a program, so Acta does not open it. Use Save as instead. | {name} s'exécuterait comme un programme : Acta ne l'ouvre pas. Utilisez Enregistrer sous. |
| `attach.open_failed` | Could not open {name}. {reason} | Impossible d'ouvrir {name}. {reason} |
| `attach.saved_back` | Saved back to “{note}”. | Modifications enregistrées dans « {note} ». |
| `attach.sync_failed` | Could not save {name} back to Acta. {reason} | Impossible d'enregistrer {name} dans Acta. {reason} |
| `disk.missing` | It is no longer there. | Il n'est plus là. |
| `disk.denied` | Access is denied. | L'accès est refusé. |
| `disk.in_use` | Another program is using it. | Un autre programme l'utilise. |
| `disk.full` | The disk is full. | Le disque est plein. |
| `disk.read_only` | The disk is read-only. | Le disque est en lecture seule. |
| `attach.edit_prompt` | {file} saved to the note. Done? | {file} enregistré dans la note. Terminé ? |
| `attach.edit_done` | Done | Terminé |
| `attach.edit_keep` | Keep editing | Continuer à modifier |
| `attach.editing` | {n} file being edited · {n} files being edited | {n} fichier en cours de modification · {n} fichiers en cours de modification |
| `attach.editing_done` | Done with {file} | Terminer {file} |
| `attach.edit_busy` | {file} is still open in another app. Close it there, then choose Done. | {file} est encore ouvert dans une autre application. Fermez-le, puis choisissez Terminé. |
| `attach.editing_show` | Show {file} in its folder | Afficher {file} dans son dossier |
| `attach.editing_discard` | Delete the copy of {file} | Supprimer la copie de {file} |
| `attach.recover_kept` | A file edited in another app was not saved back to Acta. It is listed in the status bar. · {n} files edited in another app were not saved back to Acta. They are listed in the status bar. | Un fichier modifié dans une autre application n'a pas été enregistré dans Acta. Il figure dans la barre d'état. · {n} fichiers modifiés dans une autre application n'ont pas été enregistrés dans Acta. Ils figurent dans la barre d'état. |
| `voice.button` | Dictate | Dicter |
| `voice.button_setup` | Dictate... | Dicter... |
| `voice.button_downloading` | Dictation is downloading its model: {percent} | La dictée télécharge son modèle : {percent} |
| `voice.stop` | Stop dictating | Arrêter la dictée |
| `voice.starting` | Starting... | Démarrage... |
| `voice.listening` | Listening | À l'écoute |
| `voice.writing` | Writing text... | Écriture du texte... |
| `voice.stopped_silence` | Dictation stopped after a minute of silence. | Dictée arrêtée après une minute de silence. |
| `voice.stopped_limit` | Dictation stops after 10 minutes. Start again to go on. | La dictée s'arrête après 10 minutes. Recommencez pour continuer. |
| `voice.nothing_heard` | Nothing was heard. Check the microphone in Settings > Voice. | Rien n'a été entendu. Vérifiez le micro dans Paramètres > Voix. |
| `voice.settings_link` | Voice settings | Paramètres de la voix |
| `voice.slow` | Dictation is slow on this computer. A smaller model is faster. | La dictée est lente sur cet ordinateur. Un modèle plus petit est plus rapide. |
| `voice.error.blocked` | Acta is not allowed to use the microphone. | Acta n'est pas autorisé à utiliser le micro. |
| `voice.error.open_privacy` | Open privacy settings (W) | Ouvrir les paramètres de confidentialité (W) |
| `voice.error.open_system_settings` | Open System Settings (M) | Ouvrir Réglages Système (M) |
| `voice.error.no_device` | No microphone was found. | Aucun micro n'a été trouvé. |
| `voice.error.device_lost` | The microphone stopped. What was heard is kept. | Le micro s'est arrêté. Ce qui a été entendu est conservé. |
| `voice.error.model` | The dictation model is missing or damaged. | Le modèle de dictée est absent ou endommagé. |
| `voice.error.download_again` | Download again | Télécharger à nouveau |
| `voice.error.engine` | Dictation stopped unexpectedly. Your text is safe. | La dictée s'est arrêtée de façon inattendue. Votre texte est intact. |
| `voice.error.speech_blocked` | Acta is not allowed to use the macOS recogniser. (M) | Acta n'est pas autorisé à utiliser la reconnaissance de macOS. (M) |
| `voice.setup.title` | Dictate with your voice | Dicter avec votre voix |
| `voice.setup.body` | Acta turns what you say into text on this computer. Your voice never leaves it and is never saved. | Acta transforme ce que vous dites en texte sur cet ordinateur. Votre voix n'en sort jamais et n'est jamais enregistrée. |
| `voice.setup.cpu` | {size} download · works on this computer's processor | Téléchargement de {size} · fonctionne avec le processeur de cet ordinateur |
| `voice.setup.gpu` | {size} download · uses this computer's graphics | Téléchargement de {size} · utilise la carte graphique de cet ordinateur |
| `voice.setup.free` | Free on this disk: {free}. | Libre sur ce disque : {free}. |
| `voice.setup.no_space` | Not enough free space: {size} needed, {free} free. | Pas assez d'espace libre : {size} nécessaires, {free} libres. |
| `voice.setup.system` | Use the macOS recogniser instead: nothing to download (M) | Utiliser plutôt la reconnaissance de macOS : rien à télécharger (M) |
| `voice.setup.system_primary` | Use the macOS recogniser (M) | Utiliser la reconnaissance de macOS (M) |
| `voice.setup.unavailable` | Dictation needs at least 2 GB of memory; this computer has {memory}. | La dictée demande au moins 2 Go de mémoire ; cet ordinateur en a {memory}. |
| `voice.setup.unsupported_cpu` | Dictation needs a processor from 2013 or later; this one is older. | La dictée demande un processeur de 2013 ou plus récent ; celui-ci est plus ancien. |
| `voice.setup.more` | Other models are in Settings > Voice. | Les autres modèles sont dans Paramètres > Voix. |
| `voice.setup.download` | Download {size} | Télécharger {size} |
| `voice.download.progress_title` | Downloading Whisper {model}... | Téléchargement de Whisper {model}... |
| `voice.download.bytes` | {done} of {size} | {done} sur {size} |
| `voice.download.checking` | Checking... | Vérification... |
| `voice.download.ready` | Ready. Press {shortcut} in a text, or the microphone, to dictate. | Prêt. Appuyez sur {shortcut} dans un texte, ou sur le micro, pour dicter. |
| `voice.download.hide` | Hide | Masquer |
| `voice.download.cancel` | Cancel download | Annuler le téléchargement |
| `voice.download.failed` | The download stopped. {reason} | Le téléchargement s'est arrêté. {reason} |
| `voice.download.mismatch` | The file did not match. Try again later. | Le fichier ne correspond pas. Réessayez plus tard. |
| `voice.download.offline` | There is no connection. | Il n'y a pas de connexion. |
| `settings.voice` | Voice | Voix |
| `voice.settings.engine` | Dictation | Dictée |
| `voice.settings.engine_hint` | Dictation in notes, descriptions and documents. Your voice never leaves this computer. | Dictée dans les notes, les descriptions et les documents. Votre voix ne quitte jamais cet ordinateur. |
| `voice.engine.whisper` | Whisper, on this computer | Whisper, sur cet ordinateur |
| `voice.engine.macos` | macOS recogniser, on this computer (M) | Reconnaissance de macOS, sur cet ordinateur (M) |
| `voice.engine.off` | Off | Désactivée |
| `voice.engine.none` | Not set up | Pas encore configurée |
| `voice.settings.model` | Model | Modèle |
| `voice.settings.model_hint` | Recommended for this computer: {model}. Larger models are more accurate and slower. | Recommandé pour cet ordinateur : {model}. Les modèles plus grands sont plus précis et plus lents. |
| `voice.settings.model_hint_gpu` | This computer's graphics can run the large model quickly. | La carte graphique de cet ordinateur fait tourner le grand modèle rapidement. |
| `voice.settings.gpu` | Use the graphics card | Utiliser la carte graphique |
| `voice.settings.gpu_hint` | Faster with large models. Acta uses the processor when the graphics card cannot be used. | Plus rapide avec les grands modèles. Acta utilise le processeur quand la carte graphique n'est pas utilisable. |
| `voice.settings.language` | Language | Langue |
| `voice.settings.language_hint` | Pick one if dictation mistakes one language for the other. | Choisissez-en une si la dictée confond les deux langues. |
| `voice.language.auto` | English or French, detected | Anglais ou français, détecté |
| `voice.language.en` | English | Anglais |
| `voice.language.fr` | French | Français |
| `voice.settings.microphone` | Microphone | Micro |
| `voice.settings.microphone_default` | System default | Celui du système |
| `voice.settings.shortcut` | Shortcut | Raccourci |
| `voice.settings.shortcut_hint` | Press once to start and again to stop, or hold it while you speak. | Appuyez une fois pour commencer et une autre pour arrêter, ou maintenez-le pendant que vous parlez. |
| `voice.model.tiny_hint` | {size} · for older computers; rough in French | {size} · pour les ordinateurs anciens ; approximatif en français |
| `voice.model.base_hint` | {size} · fast; fair accuracy | {size} · rapide ; précision correcte |
| `voice.model.small_hint` | {size} · good for English and French | {size} · bon en anglais et en français |
| `voice.model.turbo_hint` | {size} · most accurate; best with a graphics card | {size} · le plus précis ; idéal avec une carte graphique |
| `voice.model.recommended` | Recommended | Recommandé |
| `voice.model.download` | Download | Télécharger |
| `voice.model.in_use` | In use | Utilisé |
| `voice.model.use` | Use | Utiliser |
| `voice.model.delete` | Delete model | Supprimer le modèle |
| `voice.model.delete_title` | Delete Whisper {model}? | Supprimer Whisper {model} ? |
| `voice.model.delete_body` | It will be downloaded again ({size}) if you choose it later. | Il sera téléchargé à nouveau ({size}) si vous le choisissez plus tard. |
| `voice.model.busy` | Stop dictating before deleting the model in use. | Arrêtez la dictée avant de supprimer le modèle utilisé. |
| `voice.models.where` | Models are kept in {path}. Free on this disk: {free}. | Les modèles sont conservés dans {path}. Libre sur ce disque : {free}. |
| `voice.models.used` | Downloaded models: {size}. | Modèles téléchargés : {size}. |
| `voice.models.none` | No model downloaded yet. | Aucun modèle téléchargé pour l’instant. |
| `kb.written.document` | Written by {author} {when} | Écrit par {author} {when} |
| `kb.written.memory` | Written by {author} {when} | Écrite par {author} {when} |
| `kb.edited.document` | edited by {author} {when} | modifié par {author} {when} |
| `kb.edited.memory` | edited by {author} {when} | modifiée par {author} {when} |
| `kb.from_epic` | From epic {name} | De l'epic {name} |
| `kb.from_project` | From project {name} | Du projet {name} |
| `kb.more_inherited` | {n} more from epic and project | {n} autre hérité de l'epic et du projet · {n} autres hérités de l'epic et du projet |
| `kb.more_inherited.project` | {n} more from project {name} | {n} autre hérité du projet {name} · {n} autres hérités du projet {name} |
| `kb.more_epic` | {n} more in the topics of this epic | {n} de plus dans les sujets de cet epic |
| `kb.more_project` | {n} more in this project's epics and topics | {n} de plus dans les epics et sujets de ce projet |
| `kb.empty` | No documents or memories yet. | Aucun document ni mémoire pour l'instant. |
| `kb.empty_body` | Claude Code writes them as it works, and reads them in the next sessions. | Claude Code les écrit en travaillant, et les relit aux sessions suivantes. |
| `kb.summary.memory` | One line: the fact, in short | Une ligne : le fait, en bref |
| `kb.summary.document` | One line: what this is and when to read it | Une ligne : ce que c'est et quand le lire |
| `kb.show_history` | Show history | Afficher l'historique |
| `kb.move_epic` | Move to epic "{name}" | Déplacer vers l'epic « {name} » |
| `kb.move_project` | Move to project "{name}" | Déplacer vers le projet « {name} » |
| `kb.move_to` | Move to... | Déplacer vers... |
| `kb.save_file` | Save as file | Enregistrer comme fichier |
| `kb.saved_file` | Saved {name}. The file is not encrypted. | {name} enregistré. Le fichier n'est pas chiffré. |
| `kb.moved.project.document` | Moved to project {name}. | Déplacé vers le projet {name}. |
| `kb.moved.project.memory` | Moved to project {name}. | Déplacée vers le projet {name}. |
| `kb.moved.epic.document` | Moved to epic {name}. | Déplacé vers l'epic {name}. |
| `kb.moved.epic.memory` | Moved to epic {name}. | Déplacée vers l'epic {name}. |
| `kb.moved.topic.document` | Moved to topic {name}. | Déplacé vers le sujet {name}. |
| `kb.moved.topic.memory` | Moved to topic {name}. | Déplacée vers le sujet {name}. |
| `kb.scope` | {project} · {documents}, {memories} (the two counts are `count.documents` and `count.memories`) | {project} · {documents}, {memories} |
| `kb.search` | Search knowledge | Rechercher dans les connaissances |
| `kb.filter.level` | Level: {value} | Niveau : {value} |
| `kb.filter.kind` | Kind: {value} | Nature : {value} |
| `kb.filter.author` | Author: {value} | Auteur : {value} |
| `kb.value.all` | All | Tous |
| `kb.value.all.kind` | All (for the Kind filter) | Toutes |
| `kb.value.project` | Project | Projet |
| `kb.value.epics` | Epics | Epics |
| `kb.value.topics` | Topics | Sujets |
| `kb.value.documents` | Documents | Documents |
| `kb.value.memories` | Memories | Mémoires |
| `kb.results` | {n} result for "{query}" · {n} results for "{query}" | {n} résultat pour « {query} » · {n} résultats pour « {query} » |
| `kb.no_results` | Nothing in this project mentions "{query}". | Rien dans ce projet ne mentionne « {query} ». |
| `kb.inactive_row` | {n} superseded or retired | {n} élément remplacé ou obsolète · {n} éléments remplacés ou obsolètes |
| `kb.to_check_empty` | Nothing to check. | Rien à vérifier. |
| `kb.inactive_empty` | Nothing is superseded or retired. | Aucun élément remplacé ou obsolète. |
| `kb.reason.conflict` | May contradict {id} | Contredit peut-être {id} |
| `kb.reason.duplicate` | Possible duplicate of {id} | Doublon possible de {id} |
| `kb.reason.file_gone` | {file} was deleted or moved | {file} a été supprimé ou déplacé |
| `kb.reason.file_gone_more` | {file} and {n} more file were deleted or moved · {file} and {n} more files were deleted or moved | {file} et {n} autre fichier ont été supprimés ou déplacés · {file} et {n} autres fichiers ont été supprimés ou déplacés |
| `kb.reason.file_changed` | {file} changed since it was checked | {file} a changé depuis la dernière vérification |
| `kb.reason.file_changed_more` | {file} and {n} more file changed since they were checked · {file} and {n} more files changed since they were checked | {file} et {n} autre fichier ont changé depuis la dernière vérification · {file} et {n} autres fichiers ont changé depuis la dernière vérification |
| `kb.reason.branch_gone` | Branch {branch} no longer exists | La branche {branch} n'existe plus |
| `kb.reason.branch_merged` | Branch {branch} was merged | La branche {branch} a été fusionnée |
| `kb.reason.folder_removed` | Its folder was removed from Acta | Son dossier a été retiré d'Acta |
| `kb.reason.topic_done` | Its topic is done | Son sujet est terminé |
| `kb.reason.topic_dropped` | Its topic was dropped | Son sujet a été abandonné |
| `kb.reason.old` | Not checked for {days} days | Non vérifiée depuis {days} jours |
| `kb.verify` | Mark as still true | Marquer comme toujours valable |
| `kb.retire` | Mark as no longer true | Marquer comme obsolète |
| `kb.retired_toast.document` | Marked as no longer true. | Marqué comme obsolète. |
| `kb.retired_toast.memory` | Marked as no longer true. | Marquée comme obsolète. |
| `kb.make_live` | Make live again | Rétablir |
| `kb.notice.superseded.document` | Superseded by {title} on {date}. | Remplacé le {date} par {title}. |
| `kb.notice.superseded.memory` | Superseded by {title} on {date}. | Remplacée le {date} par {title}. |
| `kb.notice.retired.document` | Retired by {author} on {date}. | Rendu obsolète le {date} par {author}. |
| `kb.notice.retired.memory` | Retired by {author} on {date}. | Rendue obsolète le {date} par {author}. |
| `kb.notice.conflict` | May contradict {id}. | Contredit peut-être {id}. |
| `kb.notice.duplicate` | Possible duplicate of {id}. | Doublon possible de {id}. |
| `kb.this_replaces` | This replaces it | Celle-ci la remplace |
| `kb.replaced_toast` | {id} is now superseded by this. | {id} est désormais remplacée par celle-ci. |
| `kb.merge_into_id` | Merge into {id} | Fusionner dans {id} |
| `kb.merge_here` | Merge {id} into this | Fusionner {id} dans celle-ci |
| `kb.merge_into` | Merge into... | Fusionner dans... |
| `kb.merged` | Merged into {id}. | Fusionnée dans {id}. |
| `kb.prop.branch` | Branch | Branche |
| `kb.prop.sources` | Sources | Sources |
| `kb.branch.merged` | merged | fusionnée |
| `kb.branch.gone` | no longer exists | n'existe plus |
| `kb.branch.tip` | True only on this branch, in {folder}. | Valable seulement sur cette branche, dans {folder}. |
| `kb.source.entry` | {topic}, entry of {date} | {topic}, entrée du {date} |
| `kb.source.missing` | A record not in this database | Un élément absent de cette base |
| `kb.source.commit` | Commit {sha} | Commit {sha} |
| `kb.source.copy_commit` | Copy commit id | Copier l'identifiant du commit |
| `kb.source.copy_path` | {folder} · Copy path | {folder} · Copier le chemin |
| `kb.source.changed` | changed since checked | modifié depuis la vérification |
| `kb.source.gone` | deleted or moved | supprimé ou déplacé |
| `kb.prov.from` | From topic {id} | Depuis le sujet {id} |
| `kb.prov.branch` | On branch {branch} | Sur la branche {branch} |
| `kb.prov.checked.document` | Checked {when} by {author} | Vérifié {when} par {author} |
| `kb.prov.checked.memory` | Checked {when} by {author} | Vérifiée {when} par {author} |
| `kb.session.on` | A Claude Code session on {topic} | Une session Claude Code sur {topic} |
| `kb.session.any` | A Claude Code session | Une session Claude Code |
| `kb.session.branch` | Branch {branch} | Branche {branch} |
| `kb.also_open.memory` | Claude Code is working with this memory on {topic} | Claude Code travaille avec cette mémoire sur {topic} |
| `kb.also_open.document` | Claude Code is working with this document on {topic} | Claude Code travaille avec ce document sur {topic} |
| `kb.also_open.memory_any` | Claude Code is working with this memory | Claude Code travaille avec cette mémoire |
| `kb.also_open.document_any` | Claude Code is working with this document | Claude Code travaille avec ce document |
| `kb.also_open.read` | Last read {when} | Dernière lecture {when} |
| `kb.also_open.wrote` | Last changed {when} | Dernière modification {when} |
| `kb.save_merged` | Saved. Claude Code's changes to other sections are kept. | Enregistré. Les modifications de Claude Code dans les autres sections sont conservées. |
| `kb.scan_found` | Found {n} possible duplicate. · Found {n} possible duplicates. | {n} doublon possible trouvé. · {n} doublons possibles trouvés. |
| `kb.scan_show` | Show | Afficher |
| `kb.scan_none` | No possible duplicates found. | Aucun doublon possible trouvé. |
| `questions.closed` | {n} closed | {n} close · {n} closes |
| `questions.more_epic` | {n} more open in the topics of this epic | {n} autre en suspens dans les sujets de cet epic · {n} autres en suspens dans les sujets de cet epic |
| `questions.more_epic_overdue` | {n} more open in the topics of this epic, {late} overdue | {n} autre en suspens dans les sujets de cet epic, en retard · {n} autres en suspens dans les sujets de cet epic, dont {late} en retard |
| `questions.more_project` | {n} more open in this project's epics and topics | {n} autre en suspens dans les epics et sujets de ce projet · {n} autres en suspens dans les epics et sujets de ce projet |
| `questions.more_project_overdue` | {n} more open in this project's epics and topics, {late} overdue | {n} autre en suspens dans les epics et sujets de ce projet, en retard · {n} autres en suspens dans les epics et sujets de ce projet, dont {late} en retard |
| `questions.empty` | No questions yet. Note what you are waiting to hear. | Aucune question pour l'instant. Notez ce que vous attendez d'apprendre. |
| `questions.scope` | {scope} · {counts} | {scope} · {counts} |
| `count.questions_open` | {n} open | {n} en suspens |
| `count.questions_closed` | {n} closed | {n} close · {n} closes |
| `questions.whole_project` | Whole project | Tout le projet |
| `questions.none_open` | No open questions in {name}. | Aucune question en suspens dans {name}. |
| `questions.none_overdue` | No overdue questions. | Aucune question en retard. |
| `questions.none_closed` | No closed questions yet. | Aucune question close pour l'instant. |
| `question.state.open` | Open question | Question en suspens |
| `question.state.answered` | Answered | Répondue |
| `question.state.dropped` | Dropped | Abandonnée |
| `question.asked` | Asked {name} | Posée à : {name} |
| `question.by` | Answer by {date} | Réponse attendue le {date} |
| `question.answered_by` | Answer recorded {date} by {author} | Réponse notée le {date} par {author} |
| `question.dropped_by` | Dropped {date} by {author} | Abandonnée le {date} par {author} |
| `question.logged` | Logged as a decision | Consignée comme décision |
| `question.in` | in {level} | dans : {level} (`{level}` is a `level.*` string) |
| `question.field.asked` | Asked | Posée à |
| `question.field.by` | Answer by | Réponse attendue |
| `question.mark_answered` | Mark answered | Marquer comme répondue |
| `question.answer_waiting` | Answer waiting in the inbox | Réponse en attente dans la boîte de réception |
| `question.file_answer` | Open the inbox | Ouvrir la boîte de réception |
| `question.edit_answer` | Edit answer | Modifier la réponse |
| `question.set_date` | Set answer date... | Définir la date de réponse... |
| `question.clear_date` | Clear answer date | Effacer la date de réponse |
| `question.drop` | Drop question | Abandonner la question |
| `question.reopen` | Reopen | Rouvrir |
| `question.move` | Move to... | Déplacer vers... |
| `question.deleted` | Question deleted. | Question supprimée. |
| `question.restored` | Question restored. | Question restaurée. |
| `question.counter` | {n} / 300 | {n} / 300 |
| `person.none` | None | Personne |
| `count.person_asked` | {n} open question · {n} open questions | {n} question en suspens · {n} questions en suspens |
| `count.person_report` | {n} thing to report · {n} things to report | {n} élément à rapporter · {n} éléments à rapporter |
| `person.section.asked` | Questions asked | Questions posées |
| `person.section.report` | To report | À rapporter |
| `contact.section.transcripts` | In transcripts | Dans les transcriptions |
| `person.empty` | Nothing open with {name}. | Rien en cours avec : {name}. |
| `report.to` | Report to {name} | À rapporter à : {name} |
| `report.pending` | Not reported yet | Pas encore rapporté |
| `report.done` | Reported {date} | Rapporté le {date} |
| `report.mark` | Mark reported | Marquer comme rapporté |
| `report.unmark` | Mark not reported | Marquer comme non rapporté |
| `report.reported_count` | {n} reported | {n} rapporté · {n} rapportés |
| `report.filter` | Report to: {name} | À rapporter à : {name} |
| `report.filter.all` | Report to: anyone | À rapporter à : tout le monde |
| `report.filter.anyone` | Anyone | Tout le monde |
| `contact.placeholder` | Search contacts | Rechercher un contact |
| `contact.new_named` | New contact "{name}" | Nouveau contact : {name} |
| `contact.new_in` | in {level} | dans : {level} |
| `contact.new_tag` | new | nouveau |
| `contact.out_of_scope` | {name} is no longer visible here. Choose again. | Ce contact n'est plus visible ici : {name}. Choisissez à nouveau. |
| `contact.level.all` | All projects | Tous les projets |
| `contact.level.current` | Current | Actuel |
| `contact.move.blocked` | Used outside | Utilisé ailleurs |
| `contact.move.refused` | Named outside {level}: {places}. Change those first. | Cité hors de ce niveau ({level}) : {places}. Modifiez-les d'abord. |
| `contact.move.place` | {id} {title} ({field}) | {id} {title} ({field}) |
| `contact.move.more` | +{n} more | +{n} autre · +{n} autres |
| `contact.lifted` | {name} is now a contact of all projects, so {record} still sees them. | Contact étendu à tous les projets pour rester visible depuis {record} : {name}. |
| `contact.lifted.project` | {name} is now a contact of project {project}, so {record} still sees them. | Contact étendu au projet {project} pour rester visible depuis {record} : {name}. |
| `contact.lift_kept` | {name} stays a contact of all projects. | Le contact reste dans tous les projets : {name}. |
| `contact.lift_kept.project` | {name} stays a contact of project {project}. | Le contact reste au niveau du projet {project} : {name}. |
| `contacts.title` | Contacts | Contacts |
| `contacts.count` | {n} contact · {n} contacts | {n} contact · {n} contacts |
| `contacts.filter.project` | This project | Ce projet |
| `contacts.filter.all` | All | Tous |
| `contacts.new` | New contact | Nouveau contact |
| `contacts.new_here` | New contact here | Nouveau contact ici |
| `contacts.empty` | No contacts yet. A contact is added when you choose who a question is asked of or who to report to. | Aucun contact pour l'instant. Un contact s'ajoute quand vous choisissez à qui poser une question ou à qui rapporter. |
| `contacts.no_match` | No contact matches "{query}". | Aucun contact ne correspond à « {query} ». |
| `contacts.none_here` | No contacts in {project}. | Aucun contact dans {project}. |
| `contact.name_placeholder` | Name | Nom |
| `contact.name_required` | A contact needs a name. | Un contact doit avoir un nom. |
| `contact.open_count` | {n} open | {n} en cours |
| `contact.prop.job_title` | Job title | Fonction |
| `contact.prop.company` | Company | Entreprise |
| `contact.prop.level` | Level | Niveau |
| `contact.add.job_title` | Job title | Fonction |
| `contact.add.company` | Company | Entreprise |
| `contact.add.address` | How to address them | Comment s'adresser à ce contact |
| `contact.section.address` | How to address them | Comment s'adresser à ce contact |
| `contact.address_placeholder` | Formal or first name, tone, what to avoid | Vouvoiement ou tutoiement, prénom ou nom, ton, ce qu'il faut éviter |
| `contact.address_counter` | {n} / 500 | {n} / 500 |
| `contact.meta` | {id} · Added {date} by {author} | {id} · Ajouté le {date} par {author} |
| `contact.meta_updated` | {id} · Added {date} by {author} · Updated {when} | {id} · Ajouté le {date} par {author} · Modifié {when} |
| `contact.scope` | {asked}, {report} | {asked}, {report} |
| `contact.scope_projects` | {asked}, {report} in {n} projects | {asked}, {report} dans {n} projets |
| `contact.duplicate` | Another contact is also named {name}, in {level}. | Un autre contact porte aussi ce nom, dans {level} : {name}. |
| `contact.merge_into_it` | Merge into it... | Fusionner avec lui... |
| `contact.keep_both` | Keep both | Garder les deux |
| `contact.go` | Go to {name} | Ouvrir : {name} |
| `contact.rename` | Rename | Renommer |
| `contact.move` | Move to... | Déplacer vers... |
| `contact.merge` | Merge into... | Fusionner avec... |
| `contact.delete` | Delete contact | Supprimer le contact |
| `contact.merged` | Merged into {name}. | Fusionné avec : {name}. |
| `contact.deleted` | Contact deleted. | Contact supprimé. |
| `contact.restored` | Contact restored. | Contact restauré. |
| `contact.in_trash` | In the trash | Dans la corbeille |
| `doc.editing` | Editing | Modification en cours |
| `doc.needs` | A document needs a title and a summary. | Un document doit avoir un titre et un résumé. |
| `doc.summary_too_long` | A summary holds at most 120 characters. | Un résumé contient au plus 120 caractères. |
| `doc.go_heading` | Go to heading | Aller au titre |
| `doc.contents` | Contents | Sommaire |
| `doc.section_lines` | {n} line · {n} lines | {n} ligne · {n} lignes |
| `history.version` | Version from {datetime} by {author} | Version du {datetime} par {author} |
| `history.text` | Text | Texte |
| `history.changes` | Changes | Modifications |
| `history.restore` | Restore this version | Restaurer cette version |
| `history.restored` | Restored the version from {datetime}. | Version du {datetime} restaurée. |
| `history.replaced` | Replaced section {name} | Section {name} remplacée |
| `history.edited.document` | Edited | Modifié |
| `history.edited.memory` | Edited | Modifiée |
| `history.from_file.document` | Created from file | Créé depuis un fichier |
| `history.from_file.memory` | Created from file | Créée depuis un fichier |
| `history.created.document` | Created | Créé |
| `history.created.memory` | Created | Créée |
| `history.verified.document` | Marked as still true | Marqué comme toujours valable |
| `history.verified.memory` | Marked as still true | Marquée comme toujours valable |
| `history.superseded.document` | Superseded by {id} | Remplacé par {id} |
| `history.superseded.memory` | Superseded by {id} | Remplacée par {id} |
| `history.retired.document` | Retired | Rendu obsolète |
| `history.retired.memory` | Retired | Rendue obsolète |
| `history.retired_reason.document` | Retired: {reason} | Rendu obsolète : {reason} |
| `history.retired_reason.memory` | Retired: {reason} | Rendue obsolète : {reason} |
| `history.checked` | Checked “{item}” | « {item} » coché |
| `history.unchecked` | Unchecked “{item}” | « {item} » décoché |
| `history.made_live.document` | Made live again | Rétabli |
| `history.made_live.memory` | Made live again | Rétablie |
| `history.merged` | Merged {id} into this | Fusion de {id} |
| `folders.title` | Working folders | Dossiers de travail |
| `folders.from_epic` | from epic {name} | de l'epic {name} |
| `folders.from_project` | from project {name} | du projet {name} |
| `folders.add` | Add folder... | Ajouter un dossier... |
| `folders.hint` | Claude Code starts in the active folder and can also use the others. | Claude Code démarre dans le dossier actif et peut aussi utiliser les autres. |
| `folders.none` | No working folder yet. At the first start of {agent}, Acta makes one named after the project in {folder}, in your home folder. Or choose one now. | Pas encore de dossier de travail. Au premier démarrage de {agent}, Acta en crée un au nom du projet dans {folder}, dans votre dossier personnel. Vous pouvez aussi en choisir un. |
| `folders.set` | Set working folder... | Définir le dossier de travail... |
| `folders.not_found` | Not found on this computer | Introuvable sur cet ordinateur |
| `folders.locate` | Locate... | Localiser... |
| `folders.n_not_found` | {n} not found | {n} introuvable · {n} introuvables |
| `folders.also_topic` | Also attached to topic {name}. | Également rattaché au sujet {name}. |
| `folders.also_epic` | Also attached to epic {name}. | Également rattaché à l'epic {name}. |
| `folders.also_two` | Also attached to {a} and {b}. | Également rattaché à {a} et à {b}. |
| `folders.also_more` | Also attached to {a}, {b} and {n} more. | Également rattaché à {a}, à {b} et à {n} autre. · Également rattaché à {a}, à {b} et à {n} autres. |
| `folders.also_name.topic` | topic {name} | sujet {name} |
| `folders.also_name.epic` | epic {name} | epic {name} |
| `folders.also.tip` | A session started in this folder outside Acta opens on {level} and is told about both. | Une session lancée dans ce dossier hors d'Acta s'ouvre sur : {level}, et est informée des deux. |
| `folders.show.w` | Show in Explorer (W) | Afficher dans l'Explorateur |
| `folders.show.m` | Reveal in Finder (M) | Afficher dans le Finder |
| `folders.show.l` | Show in file manager (L) | Afficher dans le gestionnaire de fichiers |
| `folders.copy_path` | Copy path | Copier le chemin |
| `folders.move_up` | Move up | Monter |
| `folders.move_down` | Move down | Descendre |
| `folders.choose_other` | Choose another folder... | Choisir un autre dossier... |
| `folders.remove.topic` | Remove from this topic | Retirer de ce sujet |
| `folders.remove.epic` | Remove from this epic | Retirer de cet epic |
| `folders.remove.project` | Remove from this project | Retirer de ce projet |
| `folders.edit_in` | Edit in epic {name} | Modifier dans l'epic {name} |
| `folders.removed.topic` | {folder} removed from this topic. | {folder} retiré de ce sujet. |
| `folders.removed.epic` | {folder} removed from this epic. | {folder} retiré de cet epic. |
| `folders.removed.project` | {folder} removed from this project. | {folder} retiré de ce projet. |
| `folders.located_for` | {folder} located for epic {name} and everything under it. | {folder} localisé pour l'epic {name} et tout ce qu'il contient. |
| `folders.bulk` | {n} other folder under {root} was not found either. Apply the same change to it? · {n} other folders under {root} were not found either. Apply the same change to them? | {n} autre dossier sous {root} est également introuvable. Lui appliquer le même changement ? · {n} autres dossiers sous {root} sont également introuvables. Leur appliquer le même changement ? |
| `folders.bulk_apply` | Apply to {n} folder · Apply to {n} folders | Appliquer à {n} dossier · Appliquer à {n} dossiers |
| `folders.bulk_done` | {n} folder located. · {n} folders located. | {n} dossier localisé. · {n} dossiers localisés. |
| `folders.picker` | Choose a working folder | Choisir un dossier de travail |
| `folders.active` | Active | Actif |
| `folders.edit` | Edit folders... | Modifier les dossiers... |
| `folders.settings` | Folder settings... | Réglages du dossier... |
| `folders.group.topic` | This topic | Ce sujet |
| `folders.group.epic` | This epic | Cet epic |
| `folders.group.project` | This project | Ce projet |
| `folders.group.from_epic` | From epic {name} | De l'epic {name} |
| `folders.group.from_project` | From project {name} | Du projet {name} |
| `folders.no_own` | No folders of its own. | Aucun dossier propre. |
| `folders.not_found_short` | Not found | Introuvable |
| `folders.other_checkout` | Another checkout of {name}'s repository. Not passed to Claude Code here. | Autre copie du dépôt de {name}. Non transmise à Claude Code ici. |
| `folders.git.detached` | detached at {commit} | détaché sur {commit} |
| `folders.git.changed` | {n} changed | {n} modifié · {n} modifiés |
| `folders.git.auto_commit` | Claude Code commits automatically here | Claude Code commite automatiquement ici |
| `folders.git.auto_push` | Claude Code commits and pushes automatically here | Claude Code commite et pousse automatiquement ici |
| `folders.name` | Name | Nom |
| `folders.icon` | Icon | Icône |
| `folders.icon.auto` | Automatic | Automatique |
| `folders.icon.auto_hint` | Chosen from the folder: worktree, repository or plain folder | Choisie d'après le dossier : worktree, dépôt ou dossier simple |
| `folders.icon.folder` | Folder | Dossier |
| `folders.icon.repo` | Git repository | Dépôt git |
| `folders.icon.worktree` | Git worktree | Worktree git |
| `folders.icon.code` | Code | Code |
| `folders.icon.docs` | Documentation | Documentation |
| `folders.icon.package` | Package | Paquet |
| `folders.icon.server` | Server | Serveur |
| `folders.icon.web` | Web | Web |
| `folders.icon.mobile` | Mobile | Mobile |
| `folders.icon.data` | Data | Données |
| `folders.icon.lab` | Experiments | Expériences |
| `folders.icon.design` | Design | Design |
| `folders.commits` | Commits by Claude Code | Commits par Claude Code |
| `folders.commit.manual` | Manual | Manuel |
| `folders.commit.commit` | Commit | Commit |
| `folders.commit.push` | Commit and push | Commit et push |
| `folders.commit.manual_hint` | Claude Code commits only when asked. | Claude Code ne commite que sur demande. |
| `folders.commit.commit_hint` | Claude Code commits each finished, tested change. | Claude Code commite chaque modification terminée et testée. |
| `folders.commit.push_hint` | Then pushes to the upstream branch, never forced. It stops if a push fails. | Puis pousse vers la branche amont, jamais en force. Il s'arrête si un push échoue. |
| `folders.commit.as_user` | Commit in my name, without Co-Authored-By Claude | Commiter en mon nom, sans Co-Authored-By Claude |
| `folders.commit.on_default` | Also on {branch} | Aussi sur {branch} |
| `folders.for_page` | For this page | Pour cette page |
| `folders.for_page.inherit` | Use folder setting | Réglage du dossier |
| `folders.for_page.folder` | Folder setting: {mode}. | Réglage du dossier : {mode}. |
| `folders.for_page.from` | {from}: {mode}. | {from} : {mode}. |
| `folders.for_page.menu` | Commits for this page... | Commits pour cette page... |
| `terminal.rules_off` | This page's commit rules do not apply to this session. | Les règles de commit de cette page ne s'appliquent pas à cette session. |
| `terminal.no_random` | Claude Code was not started: the system could not make a session id. Try again. | Claude Code n'a pas été lancé : le système n'a pas pu créer d'identifiant de session. Réessayez. |
| `folders.commit.identity` | Commits as {name}. | Commits au nom de : {name}. |
| `folders.commit.no_identity` | Git has no user name here, so commits will fail. | Git n'a pas de nom d'utilisateur ici : les commits échoueront. |
| `folders.commit.file` | Saved in .claude/settings.local.json, kept out of git. | Enregistré dans .claude/settings.local.json, exclu de git. |
| `folders.commit.tracked` | .claude/settings.local.json is tracked by git here, so Acta leaves it alone. Claude Code will ask before each commit. | .claude/settings.local.json est suivi par git ici, Acta n'y touche donc pas. Claude Code demandera avant chaque commit. |
| `folders.commit.user_key` | Your own {key} setting is kept. | Votre propre réglage {key} est conservé. |
| `folders.commit.root_wins` | The repository's own attribution setting wins. | Le réglage attribution du dépôt l'emporte. |
| `folders.git.behind` | behind {n} | {n} en retard |
| `folders.git.pull` | Pull | Pull |
| `folders.git.fetch` | Fetch | Fetch |
| `folders.git.branch_tip` | Switch branch | Changer de branche |
| `folders.git.local` | Branches | Branches |
| `folders.git.remote` | Remote branches | Branches distantes |
| `folders.git.track` | track | suivre |
| `folders.git.new_branch` | New branch... | Nouvelle branche... |
| `folders.git.new_branch_hint` | Name of the new branch, from the current commit | Nom de la nouvelle branche, depuis le commit actuel |
| `folders.git.create` | Create | Créer |
| `folders.git.pulled` | Pulled {n} commit into {branch}. · Pulled {n} commits into {branch}. | {n} commit récupéré dans {branch}. · {n} commits récupérés dans {branch}. |
| `folders.git.up_to_date` | {branch} is up to date. | {branch} est à jour. |
| `folders.git.err.no_git` | Git is not installed on this computer. | Git n'est pas installé sur cet ordinateur. |
| `folders.git.err.timed_out` | Git took too long, so Acta stopped it. Nothing was changed. | Git a mis trop de temps : Acta l'a arrêté. Rien n'a été modifié. |
| `folders.git.err.no_upstream` | {branch} has no upstream branch to pull from. Nothing was changed. | {branch} n'a pas de branche amont d'où récupérer. Rien n'a été modifié. |
| `folders.git.err.detached` | There is no current branch (detached HEAD). Nothing was changed. | Il n'y a pas de branche courante (HEAD détachée). Rien n'a été modifié. |
| `folders.git.err.diverged` | {branch} and its upstream have diverged, so it cannot be fast-forwarded. Nothing was changed. | {branch} et sa branche amont ont divergé : l'avance rapide est impossible. Rien n'a été modifié. |
| `folders.git.err.local_changes` | Local changes in {folder} would be overwritten. Nothing was changed: commit them or set them aside first. | Des modifications locales de {folder} seraient écrasées. Rien n'a été modifié : commitez-les ou mettez-les de côté d'abord. |
| `folders.git.err.sign_in` | The remote asks for a sign-in, and Acta never asks for one. Nothing was changed. | Le dépôt distant demande une connexion, et Acta n'en demande jamais. Rien n'a été modifié. |
| `folders.git.err.network` | The remote could not be reached. Nothing was changed. | Le dépôt distant est injoignable. Rien n'a été modifié. |
| `folders.git.err.exists` | A branch named {branch} already exists. Nothing was changed. | Une branche nommée {branch} existe déjà. Rien n'a été modifié. |
| `folders.git.err.invalid_name` | {branch} is not a valid branch name. Nothing was changed. | {branch} n'est pas un nom de branche valide. Rien n'a été modifié. |
| `folders.git.err.no_branch` | There is no branch {branch}. Nothing was changed. | Il n'y a pas de branche {branch}. Rien n'a été modifié. |
| `folders.git.err.elsewhere` | {branch} is checked out in another worktree. Nothing was changed. | {branch} est extraite dans un autre worktree. Rien n'a été modifié. |
| `folders.git.err.other` | Git refused, and nothing was changed: {message} | Git a refusé, rien n'a été modifié : {message} |
| `folders.git.busy.title` | Claude Code is working in {folder} | Claude Code travaille dans {folder} |
| `folders.git.busy.switch` | Switching to {branch} changes the files under it while it works. It is not told. | Passer sur {branch} change ses fichiers pendant qu'il travaille. Il n'en est pas informé. |
| `folders.git.busy.pull` | Pulling changes the files under it while it works. It is not told. | Le pull change ses fichiers pendant qu'il travaille. Il n'en est pas informé. |
| `folders.git.busy.confirm_switch` | Switch anyway | Changer quand même |
| `folders.git.busy.confirm_pull` | Pull anyway | Pull quand même |
| `terminal.title` | Terminal | Terminal |
| `terminal.on_topic` | {id} {name} | {id} {name} |
| `terminal.on_epic` | {id} {name} | {id} {name} |
| `terminal.on_project` | project {name} | projet {name} |
| `terminal.ended` | Session ended. {keys} to restart. | Session terminée. {keys} pour relancer. |
| `terminal.ended_once` | Session ended. | Session terminée. |
| `terminal.ask.title` | Where should Claude Code start? | Où Claude Code doit-il démarrer ? |
| `terminal.ask.topic` | {name} has no working folder, and neither has its epic or its project. | {name} n'a pas de dossier de travail, son epic et son projet non plus. |
| `terminal.ask.epic` | {name} has no working folder, and neither has its project. | {name} n'a pas de dossier de travail, son projet non plus. |
| `terminal.ask.project` | {name} has no working folder yet. | {name} n'a pas encore de dossier de travail. |
| `terminal.ask.save` | Save as the working folder of project {name} | Enregistrer comme dossier de travail du projet {name} |
| `terminal.ask.unsaved` | If not saved, it is used until Acta quits. | S'il n'est pas enregistré, il est utilisé jusqu'à la fermeture d'Acta. |
| `terminal.ask.choose` | Choose a folder... | Choisir un dossier... |
| `terminal.missing.title` | The working folder was not found | Le dossier de travail est introuvable |
| `terminal.missing.locate` | Locate folder... | Localiser le dossier... |
| `terminal.left_out` | {folder} was not found and was left out of this session. | {folder} est introuvable et n'a pas été inclus dans cette session. |
| `terminal.located` | {folder} located. Restart the terminal to include it. | {folder} localisé. Redémarrez le terminal pour l'inclure. |
| `terminal.restart.title` | Restart the terminal? | Redémarrer le terminal ? |
| `terminal.restart.body` | Claude Code is still running in it. | Claude Code y est encore en cours d'exécution. |
| `terminal.restart.confirm` | Restart | Redémarrer |
| `terminal.missing.body.topic` | Claude Code was not started: the active folder of topic {name} is not on this computer. | Claude Code n'a pas été lancé : le dossier actif du sujet {name} n'est pas sur cet ordinateur. |
| `terminal.missing.body.epic` | Claude Code was not started: the active folder of epic {name} is not on this computer. | Claude Code n'a pas été lancé : le dossier actif de l'epic {name} n'est pas sur cet ordinateur. |
| `terminal.missing.body.project` | Claude Code was not started: the active folder of project {name} is not on this computer. | Claude Code n'a pas été lancé : le dossier actif du projet {name} n'est pas sur cet ordinateur. |
| `terminal.missing.other` | Or start in another folder: | Ou démarrer dans un autre dossier : |
| `terminal.running_in` | (running in {name}) | (lancé dans {name}) |
| `terminal.close.title` | Close the terminal? | Fermer le terminal ? |
| `terminal.close.body` | Claude Code is still running in it. | Claude Code y est encore en cours d'exécution. |
| `terminal.close.confirm` | Close terminal | Fermer le terminal |
| `quit.title` | Quit Acta? | Quitter Acta ? |
| `quit.body` | Claude Code is still running in the terminal of {project}. | Claude Code est encore en cours d'exécution dans le terminal de {project}. |
| `quit.installing` | {name} is still installing. It goes on after Acta quits, but its log is lost. | {name} est encore en cours d'installation. Elle continue après la fermeture d'Acta, mais son journal est perdu. |
| `quit.confirm` | Quit | Quitter |
| `chat.title` | Chat | Chat |
| `chat.open_browser` | Open in browser | Ouvrir dans le navigateur |
| `chat.reload` | Reload | Recharger |
| `chat.help` | Sign-in help | Aide à la connexion |
| `chat.start.title` | Chat with Claude | Discuter avec Claude |
| `chat.start.body` | claude.ai in a panel, signed in with your own account. Acta never reads the page. | claude.ai dans un panneau, avec votre propre compte. Acta ne lit jamais la page. |
| `chat.start.memory` | Uses about 400 MB of memory once opened. | Utilise environ 400 Mo de mémoire une fois ouvert. |
| `chat.start.here` | Open claude.ai here | Ouvrir claude.ai ici |
| `chat.start.browser` | Open in your browser | Ouvrir dans votre navigateur |
| `chat.starting` | Opening claude.ai... | Ouverture de claude.ai... |
| `chat.signin` | Sign in by email: open the link, then type the code it shows here. Google or Apple sign-in may be refused. | Connectez-vous par e-mail : ouvrez le lien, puis saisissez ici le code affiché. La connexion Google ou Apple peut être refusée. |
| `chat.hidden` | The chat is hidden while this is open. | Le chat est masqué tant que ceci est ouvert. |
| `chat.runtime.title` | The chat panel needs WebView2 | Le panneau de chat a besoin de WebView2 |
| `chat.runtime.body` | WebView2 is not installed, so claude.ai cannot show here. Everything else works. | WebView2 n'est pas installé : claude.ai ne peut pas s'afficher ici. Tout le reste fonctionne. |
| `chat.runtime.get` | Get WebView2 | Obtenir WebView2 |
| `chat.browser` | Open claude.ai in your browser | Ouvrir claude.ai dans votre navigateur |
| `chat.failed.title` | claude.ai could not be opened here | claude.ai n'a pas pu être ouvert ici |
| `chat.failed.offline` | There is no connection. | Il n'y a pas de connexion. |
| `chat.signout` | Sign out and clear chat data... | Se déconnecter et effacer les données du chat... |
| `chat.signout.title` | Sign out and clear chat data? | Se déconnecter et effacer les données du chat ? |
| `chat.signout.body` | Signs you out of claude.ai here. Your conversations stay in your Claude account. | Vous déconnecte de claude.ai ici. Vos conversations restent dans votre compte Claude. |
| `chat.signout.confirm` | Sign out and clear | Se déconnecter et effacer |
| `common.more` | More | Plus |
| `chat.clear_failed` | The chat data could not be deleted. Acta tries again at the next start. | Les données du chat n'ont pas pu être supprimées. Acta réessaiera au prochain démarrage. |
| `tab.open_new` | Open in new tab | Ouvrir dans un nouvel onglet |
| `tab.close` | Close tab | Fermer l'onglet |
| `tab.close_others` | Close other tabs | Fermer les autres onglets |
| `tab.reopen` | Reopen closed tab | Rouvrir l'onglet fermé |
| `view.projects` | Projects | Projets |
| `area.left` | Left sidebar | Barre latérale gauche |
| `area.right` | Right sidebar | Barre latérale droite |
| `area.bottom` | Bottom panel | Panneau du bas |
| `area.page` | Page area | Zone des pages |
| `area.hide.left` | Hide left sidebar | Masquer la barre latérale gauche |
| `area.hide.right` | Hide right sidebar | Masquer la barre latérale droite |
| `area.hide.bottom` | Hide bottom panel | Masquer le panneau du bas |
| `area.empty` | Drag a view here, or move one from the palette. | Faites glisser une vue ici, ou déplacez-en une depuis la palette. |
| `view.actions` | View actions | Actions de la vue |
| `view.move_left` | Move to left sidebar | Déplacer dans la barre latérale gauche |
| `view.move_right` | Move to right sidebar | Déplacer dans la barre latérale droite |
| `view.move_bottom` | Move to bottom panel | Déplacer dans le panneau du bas |
| `view.move_page` | Move to page area | Déplacer dans la zone des pages |
| `view.split_off` | Split from group | Séparer du groupe |
| `view.hide` | Hide | Masquer |
| `layout.menu` | Layout | Disposition |
| `layout.group` | Group {n} | Groupe {n} |
| `layout.webview_hidden` | Hidden while you rearrange the layout. | Masqué pendant la réorganisation de la disposition. |
| `layout.moved.left` | View moved to the left sidebar: {view} | Vue déplacée dans la barre latérale gauche : {view} |
| `layout.moved.right` | View moved to the right sidebar: {view} | Vue déplacée dans la barre latérale droite : {view} |
| `layout.moved.bottom` | View moved to the bottom panel: {view} | Vue déplacée dans le panneau du bas : {view} |
| `layout.moved.page` | View moved to the page area: {view} | Vue déplacée dans la zone des pages : {view} |
| `layout.hidden` | View hidden: {view} | Vue masquée : {view} |
| `layout.reset_done` | Layout reset. | Disposition réinitialisée. |
| `layout.no_room` | Not enough room: {reason} | Pas assez de place : {reason} |
| `layout.no_room.left` | the window is too narrow for both sidebars. | la fenêtre est trop étroite pour les deux barres latérales. |
| `layout.no_room.hide_right` | Hide the right sidebar and move | Masquer la barre latérale droite et déplacer |
| `palette.recent` | Recent | Récents |
| `palette.topics` | Topics | Sujets |
| `palette.commands` | Commands | Commandes |
| `palette.projects` | Projects | Projets |
| `palette.epics` | Epics | Epics |
| `palette.content` | In content | Dans le contenu |
| `palette.hint.open` | {keys} open | {keys} ouvrir |
| `palette.hint.tab` | {keys} open in new tab | {keys} ouvrir dans un nouvel onglet |
| `palette.hint.create` | {keys} create | {keys} créer |
| `palette.hint.choose` | {keys} choose | {keys} choisir |
| `palette.hint.close` | {keys} close | {keys} fermer |
| `palette.none` | Nothing matches "{query}". {keys} creates a topic with this title. | Aucun résultat pour « {query} ». {keys} crée un sujet avec ce titre. |
| `palette.search_failed` | Search failed. Try again. | La recherche a échoué. Réessayez. |
| `palette.no_choice` | Nothing matches "{query}". | Aucun résultat pour « {query} ». |
| `cmd.go_topic` | Go to topic... | Aller au sujet... |
| `cmd.capture` | Capture a note | Saisir une note |
| `cmd.new_topic` | New topic | Nouveau sujet |
| `cmd.go_inbox` | Go to inbox | Aller à la boîte de réception |
| `cmd.show_blocked` | Show blocked topics | Afficher les sujets bloqués |
| `cmd.show_idle` | Show topics with no activity | Afficher les sujets sans activité |
| `cmd.show_done_week` | Show topics done in the last 7 days | Afficher les sujets terminés ces 7 derniers jours |
| `cmd.show_decided_week` | Show topics with a decision in the last 7 days | Afficher les sujets avec une décision ces 7 derniers jours |
| `cmd.show_created_week` | Show topics created in the last 7 days | Afficher les sujets créés ces 7 derniers jours |
| `cmd.show_to_check` | Show knowledge to check | Afficher les connaissances à vérifier |
| `cmd.show_inactive` | Show superseded and retired | Afficher les éléments remplacés et obsolètes |
| `cmd.show_questions_late` | Show questions past their answer date | Afficher les questions dont la date de réponse est passée |
| `cmd.overview_more` | Overview: Show more | Vue d'ensemble : afficher plus |
| `cmd.overview_less` | Overview: Show less | Vue d'ensemble : afficher moins |
| `cmd.back` | Back | Précédent |
| `cmd.forward` | Forward | Suivant |
| `cmd.undo` | Undo | Annuler |
| `cmd.redo` | Redo | Rétablir |
| `cmd.zoom` | Maximize focused area | Agrandir au maximum la zone active |
| `cmd.set_status` | Set status: {status} | Définir le statut : {status} |
| `cmd.due_set` | Set due date... | Définir l'échéance... |
| `cmd.due_clear` | Clear due date | Effacer l'échéance |
| `cmd.questions_open` | Go to questions | Aller aux questions |
| `cmd.report_set` | Set Report to... | Définir « À rapporter à »... |
| `cmd.report_clear` | Clear Report to | Effacer « À rapporter à » |
| `cmd.reported` | Mark reported | Marquer comme rapporté |
| `cmd.unreported` | Mark not reported | Marquer comme non rapporté |
| `cmd.question_answer` | Mark question answered | Marquer la question comme répondue |
| `cmd.question_edit` | Edit question | Modifier la question |
| `cmd.question_date` | Set answer date... | Définir la date de réponse... |
| `cmd.question_date_clear` | Clear answer date | Effacer la date de réponse |
| `cmd.question_drop` | Drop question | Abandonner la question |
| `cmd.question_reopen` | Reopen question | Rouvrir la question |
| `cmd.question_move` | Move question to... | Déplacer la question vers... |
| `cmd.question_delete` | Delete question | Supprimer la question |
| `cmd.contacts_open` | Go to contacts | Aller aux contacts |
| `cmd.contact_go` | Go to contact... | Aller à un contact... |
| `cmd.contact_new` | New contact | Nouveau contact |
| `cmd.contact_rename` | Rename contact | Renommer le contact |
| `cmd.contact_job_title` | Set job title... | Définir la fonction... |
| `cmd.contact_company` | Set company... | Définir l'entreprise... |
| `cmd.contact_address` | Edit how to address them | Modifier comment s'adresser à ce contact |
| `cmd.contact_move` | Move contact to... | Déplacer le contact vers... |
| `cmd.contact_merge` | Merge contact into... | Fusionner le contact avec... |
| `cmd.contact_delete` | Delete contact | Supprimer le contact |
| `cmd.profile_name` | Set your name | Définir votre nom |
| `cmd.profile_job_title` | Set your job title | Définir votre fonction |
| `cmd.settings` | Open settings | Ouvrir les paramètres |
| `cmd.theme` | Theme: {value} | Thème : {value} |
| `cmd.text_size` | Text size: {value} | Taille du texte : {value} |
| `cmd.sections_collapse` | Collapse all sections | Replier toutes les sections |
| `cmd.sections_expand` | Expand all sections | Déplier toutes les sections |
| `cmd.zoom_in` | Zoom in | Zoom avant |
| `cmd.zoom_out` | Zoom out | Zoom arrière |
| `cmd.zoom_reset` | Reset zoom | Réinitialiser le zoom |
| `cmd.zoom_to` | Zoom: {value} | Zoom : {value} |
| `cmd.network_test` | Test connection | Tester la connexion |
| `cmd.proxy` | Proxy: {value} | Proxy : {value} |
| `cmd.language` | Language: {value} | Langue : {value} |
| `cmd.new_project` | New project... | Nouveau projet... |
| `cmd.tree_collapse_all` | Projects: Collapse all | Projets : tout replier |
| `cmd.new_epic` | New epic... | Nouvel epic... |
| `cmd.switch_project` | Switch project... | Changer de projet... |
| `cmd.view_show` | {view}: Show | {view} : afficher |
| `cmd.view_hide` | {view}: Hide | {view} : masquer |
| `cmd.view_left` | {view}: Move to left sidebar | {view} : déplacer dans la barre latérale gauche |
| `cmd.view_right` | {view}: Move to right sidebar | {view} : déplacer dans la barre latérale droite |
| `cmd.view_bottom` | {view}: Move to bottom panel | {view} : déplacer dans le panneau du bas |
| `cmd.view_page` | {view}: Move to page area | {view} : déplacer dans la zone des pages |
| `cmd.view_split_off` | {view}: Split from group | {view} : séparer du groupe |
| `cmd.split_right` | Split right | Diviser vers la droite |
| `cmd.split_down` | Split down | Diviser vers le bas |
| `cmd.tab_next_group` | Move tab to next group | Déplacer l'onglet dans le groupe suivant |
| `cmd.tab_prev_group` | Move tab to previous group | Déplacer l'onglet dans le groupe précédent |
| `cmd.join_groups` | Join groups | Réunir les groupes |
| `cmd.next_area` | Focus next area | Aller à la zone suivante |
| `cmd.prev_area` | Focus previous area | Aller à la zone précédente |
| `cmd.grow_area` | Grow focused area | Agrandir la zone active |
| `cmd.shrink_area` | Shrink focused area | Réduire la zone active |
| `cmd.layout_undo` | Undo layout change | Annuler le changement de disposition |
| `cmd.layout_reset` | Reset layout | Réinitialiser la disposition |
| `cmd.setup` | Set up Claude Code | Configurer Claude Code |
| `cmd.restart_update` | Restart to update | Redémarrer pour mettre à jour |
| `cmd.terminal_larger` | Increase terminal text size | Augmenter la taille du texte du terminal |
| `cmd.terminal_smaller` | Decrease terminal text size | Réduire la taille du texte du terminal |
| `cmd.auto_memory_off` | Turn off Claude Code's own memory in attached folders | Désactiver la mémoire propre à Claude Code dans les dossiers rattachés |
| `cmd.auto_memory_on` | Leave Claude Code's own memory on in attached folders | Laisser active la mémoire propre à Claude Code dans les dossiers rattachés |
| `cmd.shortcuts` | Keyboard shortcuts | Raccourcis clavier |
| `cmd.kb_open` | Open document or memory... | Ouvrir un document ou une mémoire... |
| `cmd.kb_go` | Go to knowledge base | Aller aux connaissances |
| `cmd.kb_search` | Search knowledge... | Rechercher dans les connaissances... |
| `cmd.kb_review` | Review memories written by Claude Code | Revoir les mémoires écrites par Claude Code |
| `cmd.kb_from_file` | New document from file... | Nouveau document depuis un fichier... |
| `cmd.kb_to_memory` | Change kind to memory | Convertir en mémoire |
| `cmd.kb_to_document` | Change kind to document | Convertir en document |
| `cmd.kb_verify` | Mark as still true | Marquer comme toujours valable |
| `cmd.kb_retire` | Mark as no longer true | Marquer comme obsolète |
| `cmd.kb_make_live` | Make live again | Rétablir |
| `cmd.kb_merge` | Merge into... | Fusionner dans... |
| `cmd.kb_keep_both` | Keep both {a} and {b} | Garder les deux : {a} et {b} |
| `cmd.kb_replace` | Replace {id} with this | Remplacer {id} par celle-ci |
| `cmd.kb_find_duplicates` | Find duplicate memories | Trouver les mémoires en double |
| `cmd.go_heading` | Go to heading... | Aller au titre... |
| `cmd.save_file` | Save as file... | Enregistrer comme fichier... |
| `cmd.attach` | Attach files... | Joindre des fichiers... |
| `cmd.attachment_save` | Save file as... | Enregistrer le fichier sous... |
| `cmd.attachment_open` | Open file in another app | Ouvrir le fichier dans une autre application |
| `cmd.export` | Back up... | Sauvegarder... |
| `cmd.handover` | Hand over topics... | Transmettre des sujets... |
| `cmd.import` | Import... | Importer... |
| `cmd.snapshot` | Restore from snapshot... | Restaurer depuis un instantané... |
| `cmd.folders_add` | Add working folder... | Ajouter un dossier de travail... |
| `cmd.folders_show` | Show working folders | Afficher les dossiers de travail |
| `cmd.folder_up` | Move folder up | Monter le dossier |
| `cmd.folder_down` | Move folder down | Descendre le dossier |
| `cmd.folder_locate` | Locate folder... | Localiser le dossier... |
| `cmd.folder_copy` | Copy folder path | Copier le chemin du dossier |
| `cmd.folder_show.w` | Show folder in Explorer (W) | Afficher le dossier dans l'Explorateur |
| `cmd.folder_show.m` | Reveal folder in Finder (M) | Afficher le dossier dans le Finder |
| `cmd.folder_show.l` | Show folder in file manager (L) | Afficher le dossier dans le gestionnaire de fichiers |
| `cmd.folder_remove.topic` | Remove folder from this topic | Retirer le dossier de ce sujet |
| `cmd.folder_remove.epic` | Remove folder from this epic | Retirer le dossier de cet epic |
| `cmd.folder_remove.project` | Remove folder from this project | Retirer le dossier de ce projet |
| `cmd.folders_bulk` | Apply the same change to {n} folder · Apply the same change to {n} folders | Appliquer le même changement à {n} dossier · Appliquer le même changement à {n} dossiers |
| `cmd.folder_switch` | Switch active folder... | Changer de dossier actif... |
| `cmd.folder_active` | Make folder active | Rendre le dossier actif |
| `cmd.folder_settings` | Folder settings... | Réglages du dossier... |
| `cmd.commit_mode` | Set commit mode... | Définir le mode de commit... |
| `cmd.commit_mode.manual` | Manual | Manuel |
| `cmd.commit_mode.commit` | Commit automatically | Commiter automatiquement |
| `cmd.commit_mode.push` | Commit and push automatically | Commiter et pousser automatiquement |
| `cmd.folder_pull` | Pull active folder | Pull du dossier actif |
| `cmd.folder_fetch` | Fetch active folder | Fetch du dossier actif |
| `cmd.folder_branch` | Switch branch of active folder... | Changer de branche du dossier actif... |
| `cmd.dictate` | Dictate | Dicter |
| `cmd.dictate_stop` | Stop dictating | Arrêter la dictée |
| `cmd.voice_settings` | Voice settings | Paramètres de la voix |
| `slash.h1` | Heading 1 | Titre 1 |
| `slash.h2` | Heading 2 | Titre 2 |
| `slash.h3` | Heading 3 | Titre 3 |
| `slash.bullets` | Bulleted list | Liste à puces |
| `slash.numbers` | Numbered list | Liste numérotée |
| `slash.tasks` | Task list | Liste de tâches |
| `slash.quote` | Quote | Citation |
| `slash.code` | Code block | Bloc de code |
| `slash.table` | Table | Tableau |
| `slash.divider` | Divider | Séparateur |
| `slash.table_header` | Column | Colonne |
| `ready.title` | Ready for Claude Code | Prêt pour Claude Code |
| `ready.hint` | What Claude Code uses on this computer. Nothing is installed without your click. | Ce que Claude Code utilise sur cet ordinateur. Rien n'est installé sans votre clic. |
| `ready.claude` | Claude Code | Claude Code |
| `ready.claude.why` | Runs in Acta's terminal and does the work. Required. | S'exécute dans le terminal d'Acta et fait le travail. Requis. |
| `ready.signin` | Signed in to Claude | Connecté à Claude |
| `ready.signin.why` | Claude Code needs your Claude subscription. You sign in once, in Acta's terminal. | Claude Code a besoin de votre abonnement Claude. Vous vous connectez une fois, dans le terminal d'Acta. |
| `ready.git` | Git | Git |
| `ready.git.why` | Commits, branches and worktrees. Recommended. | Commits, branches et worktrees. Recommandé. |
| `ready.git.why_windows` | Commits and branches, and Git Bash, the shell Claude Code prefers on Windows. Recommended. | Commits et branches, et Git Bash, le shell que Claude Code préfère sous Windows. Recommandé. |
| `ready.gh` | GitHub CLI | GitHub CLI |
| `ready.gh.why` | Lets Claude Code open pull requests and read issues on GitHub. Optional. | Permet à Claude Code d'ouvrir des pull requests et de lire les issues sur GitHub. Facultatif. |
| `ready.state.found` | {version} | {version} |
| `ready.state.with_bash` | {version} · with Git Bash | {version} · avec Git Bash |
| `ready.state.without_bash` | {version} · without Git Bash: Claude Code will use PowerShell | {version} · sans Git Bash : Claude Code utilisera PowerShell |
| `ready.state.missing` | Not installed | Non installé |
| `ready.state.missing_optional` | Not installed · optional | Non installé · facultatif |
| `ready.state.outdated` | {version} · {minimum} or later needed | {version} · {minimum} ou ultérieure requise |
| `ready.state.installing` | Installing... {elapsed} | Installation... {elapsed} |
| `ready.state.updating` | Updating... {elapsed} | Mise à jour... {elapsed} |
| `ready.state.terminal` | Finish in the terminal | Terminez dans le terminal |
| `ready.state.macos` | Finish in the macOS window | Terminez dans la fenêtre de macOS |
| `ready.state.failed` | Install failed | Échec de l'installation |
| `ready.state.signed_in` | Signed in | Connecté |
| `ready.state.api_key` | Using an API key | Clé API utilisée |
| `ready.state.api_key.tip` | Acta works best with a Claude subscription. | Acta fonctionne au mieux avec un abonnement Claude. |
| `ready.state.signed_out` | Not signed in | Non connecté |
| `ready.install` | Install... | Installer... |
| `ready.update` | Update... | Mettre à jour... |
| `ready.signin_button` | Sign in... | Se connecter... |
| `ready.signin.needs_claude` | Install Claude Code first | Installez d'abord Claude Code |
| `ready.show_command` | Show command | Afficher la commande |
| `ready.download` | Open download page | Ouvrir la page de téléchargement |
| `ready.winget_instead` | Install with winget instead | Installer avec winget à la place |
| `ready.show_terminal` | Show terminal | Afficher le terminal |
| `ready.show_log` | Show log | Afficher le journal |
| `ready.hide_log` | Hide log | Masquer le journal |
| `ready.copy_log` | Copy log | Copier le journal |
| `ready.copy_command` | Copy command | Copier la commande |
| `ready.check_again` | Check again | Vérifier à nouveau |
| `ready.one_at_a_time` | One install at a time | Une installation à la fois |
| `ready.failed.exit` | The installer stopped with code {code}. | Le programme d'installation s'est arrêté avec le code {code}. |
| `ready.failed.not_found` | Installed, but Acta cannot find {name} yet. Restart Acta. | Installé, mais Acta ne trouve pas encore {name}. Redémarrez Acta. |
| `ready.failed.no_start` | Could not start the installer. | Impossible de lancer le programme d'installation. |
| `ready.unknown.no_answer` | No answer within {seconds} s. | Pas de réponse en {seconds} s. |
| `ready.unknown.not_run` | It could not be run. | Impossible de le lancer. |
| `ready.unknown.no_version` | It did not print a version. | Il n'a pas indiqué de version. |
| `ready.unknown.failed` | {command} failed. | {command} a échoué. |
| `ready.no_manager` | No package manager Acta can use was found here. Install {name} from its download page, then check again. | Aucun gestionnaire de paquets utilisable par Acta n'a été trouvé. Installez {name} depuis sa page de téléchargement, puis vérifiez à nouveau. |
| `ready.dialog.install` | Install {name}? | Installer {name} ? |
| `ready.dialog.update` | Update {name}? | Mettre à jour {name} ? |
| `ready.from.vendor` | Acta runs {name}'s official installer, exactly as its documentation gives it. | Acta exécute le programme d'installation officiel de {name}, tel que le donne sa documentation. |
| `ready.from.winget` | Acta runs Windows Package Manager (winget), which downloads {name} from its publisher and checks it against the hash in winget's catalogue. | Acta exécute le gestionnaire de paquets de Windows (winget), qui télécharge {name} depuis son éditeur et le vérifie avec l'empreinte du catalogue de winget. |
| `ready.from.homebrew` | Acta runs Homebrew, which downloads {name} and checks it. | Acta exécute Homebrew, qui télécharge {name} et le vérifie. |
| `ready.from.apple` | macOS installs Apple's Command Line Tools, which include Git, in its own window. | macOS installe les Command Line Tools d'Apple, qui contiennent Git, dans sa propre fenêtre. |
| `ready.from.system` | Your system's package manager installs it, in Acta's terminal. It asks for your password there; Acta never sees it. | Le gestionnaire de paquets de votre système l'installe, dans le terminal d'Acta. Il y demande votre mot de passe ; Acta ne le voit jamais. |
| `ready.scope.user` | For you only. No administrator rights needed. | Pour vous seulement. Aucun droit d'administrateur nécessaire. |
| `ready.scope.user_uac` | For you only. Windows may still ask for permission. | Pour vous seulement. Windows peut tout de même demander une autorisation. |
| `ready.scope.system` | For all users of this computer. Administrator rights needed. | Pour tous les utilisateurs de cet ordinateur. Droits d'administrateur nécessaires. |
| `ready.agreements` | Installing accepts the publisher's licence and the terms of winget's catalogue. | Installer vaut acceptation de la licence de l'éditeur et des conditions du catalogue de winget. |
| `ready.updates.self` | Claude Code then updates itself. | Claude Code se met ensuite à jour tout seul. |
| `ready.updates.winget` | Updates come from winget, not from Acta. | Les mises à jour viennent de winget, pas d'Acta. |
| `ready.updates.homebrew` | Updates come from Homebrew, not from Acta. | Les mises à jour viennent de Homebrew, pas d'Acta. |
| `ready.updates.apple` | Updates come from macOS Software Update. | Les mises à jour viennent de la mise à jour de logiciels de macOS. |
| `ready.updates.system` | Updates come with your system's updates, not from Acta. | Les mises à jour arrivent avec celles de votre système, pas d'Acta. |
| `ready.uninstall` | To remove it later, use {manager}; removing Acta leaves it installed. | Pour le retirer plus tard, utilisez {manager} ; désinstaller Acta le laisse en place. |
| `ready.uninstall.native` | the steps on Claude Code's setup page | les étapes de la page d'installation de Claude Code |
| `ready.dialog.command` | Command | Commande |
| `ready.dialog.confirm_install` | Install | Installer |
| `ready.dialog.confirm_update` | Update | Mettre à jour |
| `ready.dialog.confirm_terminal` | Open in terminal | Ouvrir dans le terminal |
| `ready.signin.hint` | A terminal opens with Claude Code. Follow its steps in your browser; Acta never sees your password or token. | Un terminal s'ouvre avec Claude Code. Suivez ses étapes dans votre navigateur ; Acta ne voit jamais votre mot de passe ni votre jeton. |
| `settings.appearance` | Appearance | Apparence |
| `settings.profile` | Profile | Profil |
| `settings.profile.hint` | Claude Code sees your name and job title. | Claude Code voit votre nom et votre fonction. |
| `settings.profile.name` | Name | Nom |
| `settings.profile.name_hint` | Shown on what you write. | Affiché sur ce que vous écrivez. |
| `settings.profile.job_title` | Job title | Fonction |
| `settings.theme` | Theme | Thème |
| `settings.theme.system` | System | Système |
| `settings.theme.light` | Light | Clair |
| `settings.theme.dark` | Dark | Sombre |
| `settings.language` | Language | Langue |
| `settings.language.hint` | What you and Claude Code write is never translated. | Ce que vous et Claude Code écrivez n'est jamais traduit. |
| `settings.zoom` | Zoom | Zoom |
| `settings.zoom.hint` | Everything in the window. | Tout le contenu de la fenêtre. |
| `settings.text_size` | Text size | Taille du texte |
| `settings.text_size.hint` | Timelines, notes and documents. | Journaux, notes et documents. |
| `settings.text_size.small` | Small | Petit |
| `settings.text_size.default` | Default | Normal |
| `settings.text_size.large` | Large | Grand |
| `settings.layout` | Layout | Disposition |
| `settings.layout.desc` | Puts every view back in its default place. | Remet chaque vue à sa place par défaut. |
| `settings.terminal_size` | Terminal text size | Taille du texte du terminal |
| `settings.folders` | Working folders | Dossiers de travail |
| `settings.auto_memory` | Turn off Claude Code's own memory in attached folders | Désactiver la mémoire propre à Claude Code dans les dossiers rattachés |
| `settings.auto_memory.hint` | When a folder is attached, Acta writes autoMemoryEnabled: false to its .claude/settings.local.json, so that what Claude Code learns is kept in Acta, where you can read it. | Quand un dossier est rattaché, Acta écrit autoMemoryEnabled: false dans son .claude/settings.local.json, afin que ce que Claude Code apprend soit conservé dans Acta, où vous pouvez le lire. |
| `settings.not_found` | Folders not found | Dossiers introuvables |
| `settings.auto_commit.hint` | Default for folders that commit automatically. | Par défaut pour les dossiers qui commitent automatiquement. |
| `settings.claude` | Claude Code | Claude Code |
| `settings.check.files` | Plugin files written | Fichiers du plugin écrits |
| `settings.check.plugin` | Plugin installed | Plugin installé |
| `settings.check.rule` | Permission rules added | Règles d'autorisation ajoutées |
| `settings.check.done` | Done | Fait |
| `settings.check.missing` | Missing | À faire |
| `settings.check.unknown` | Could not check | Vérification impossible |
| `settings.status.ready` | Acta is set up in Claude Code | Acta est configuré dans Claude Code |
| `settings.status.partial` | Setup incomplete: {n} of 3 steps done · Setup incomplete: {n} of 3 steps done | Configuration incomplète : {n} étape sur 3 faite · Configuration incomplète : {n} étapes sur 3 faites |
| `settings.status.unknown` | Could not check the setup | Impossible de vérifier la configuration |
| `settings.setup` | Set up Claude Code | Configurer Claude Code |
| `settings.setup_again` | Run setup again | Relancer la configuration |
| `settings.setup_remove` | Remove from Claude Code | Retirer de Claude Code |
| `settings.setup.hint` | Lets Claude Code read and update your projects in Acta. | Permet à Claude Code de lire et de mettre à jour vos projets dans Acta. |
| `settings.setup.what` | What setup changes | Ce que change la configuration |
| `settings.setup.details` | Setup installs Acta's plugin in Claude Code and writes to ~/.claude/settings.json: three permission rules that let Claude Code use Acta, its browser and its vault without asking, rules that stop it reading or editing Acta's own data files, and Acta's status line (after your own status line, if you have one). It also turns Claude Code's own memory off in the open project's folders. Remove undoes all of it. | La configuration installe le plugin d'Acta dans Claude Code et écrit dans ~/.claude/settings.json : trois règles d'autorisation qui permettent à Claude Code d'utiliser Acta, son navigateur et ses accès sans demander, des règles qui l'empêchent de lire ou de modifier les fichiers de données d'Acta, et la ligne d'état d'Acta (après votre propre ligne d'état, si vous en avez une). Elle désactive aussi la mémoire propre à Claude Code dans les dossiers du projet ouvert. Retirer annule tout cela. |
| `settings.remove.title` | Remove Acta from Claude Code? | Retirer Acta de Claude Code ? |
| `settings.remove.body` | Removes Acta's plugin, permission rules and status line from Claude Code, and turns its own memory back on. Your projects stay in Acta. | Retire de Claude Code le plugin, les règles d'autorisation et la ligne d'état d'Acta, et réactive sa propre mémoire. Vos projets restent dans Acta. |
| `settings.remove.confirm` | Remove | Retirer |
| `settings.data` | Data | Données |
| `settings.export.last` | Last backup: {days} (`time.days` or `time.today_word`) | Dernière sauvegarde : {days} |
| `settings.export.never` | Never backed up | Jamais sauvegardé |
| `settings.reset.label` | All data | Toutes les données |
| `settings.reset` | Reset Acta... | Réinitialiser Acta... |
| `settings.snapshots.today` | {n} snapshot, from today, {time} · {n} snapshots, newest today, {time} | {n} instantané, d'aujourd'hui à {time} · {n} instantanés, le plus récent d'aujourd'hui à {time} |
| `settings.snapshots.older` | {n} snapshot, from {datetime} · {n} snapshots, newest {datetime} | {n} instantané, du {datetime} · {n} instantanés, le plus récent du {datetime} |
| `settings.snapshots` | Snapshots | Instantanés |
| `settings.restore` | Restore... | Restaurer... |
| `settings.trash_count` | {n} item · {n} items | {n} élément · {n} éléments |
| `settings.database` | Database | Base de données |
| `settings.attachments` | Attached files: {size} in {count} | Fichiers joints : {size} dans {count} (`{count}` is `attach.count`) |
| `settings.chat` | Chat | Chat |
| `settings.chat_data` | Chat data | Données du chat |
| `settings.network` | Network | Réseau |
| `settings.proxy` | Proxy | Proxy |
| `settings.proxy.system` | System | Système |
| `settings.proxy.none` | None | Aucun |
| `settings.proxy.manual` | Manual | Manuel |
| `settings.proxy.direct` | Acta connects directly. | Acta se connecte directement. |
| `settings.proxy.through` | Acta goes through {proxy}, {source}. | Acta passe par {proxy}, {source}. |
| `settings.proxy.from_pac` | from a PAC file | d'après un fichier PAC |
| `settings.proxy.from_env` | from {variable} | d'après {variable} |
| `settings.proxy.from_system` | from this computer's settings | d'après les réglages de cet ordinateur |
| `settings.proxy.from_here` | set here | réglé ici |
| `settings.proxy.no_address` | No address yet: Acta connects directly. | Pas encore d'adresse : Acta se connecte directement. |
| `settings.proxy.address` | Address | Adresse |
| `settings.proxy.address_invalid` | Type an address like proxy.example.com:8080. | Saisissez une adresse comme proxy.example.com:8080. |
| `settings.proxy.bypass` | Bypass | Exceptions |
| `settings.proxy.username` | Username | Nom d'utilisateur |
| `settings.proxy.password` | Password | Mot de passe |
| `settings.proxy.entry_title` | Proxy | Proxy |
| `settings.proxy.in_vault` | In the vault: {entry} | Dans les accès : {entry} |
| `settings.proxy.set_password` | Set password... | Définir le mot de passe... |
| `settings.proxy.change_password` | Change password... | Changer le mot de passe... |
| `settings.proxy.vault_locked` | In the vault, which is locked. | Dans les accès, qui sont verrouillés. |
| `settings.proxy.needs_vault` | A proxy password is kept in the vault. | Le mot de passe d'un proxy est gardé dans les accès. |
| `settings.network.test_label` | Test connection | Tester la connexion |
| `settings.network.test_hint` | Checks the three places Acta reaches. | Vérifie les trois adresses que joint Acta. |
| `settings.network.test` | Test connection | Tester la connexion |
| `settings.network.outside` | Claude Code in other terminals | Claude Code dans d'autres terminaux |
| `settings.network.outside_hint` | Acta's terminal sets these itself. Add them to your environment for sessions started elsewhere. | Le terminal d'Acta les définit lui-même. Ajoutez-les à votre environnement pour les sessions lancées ailleurs. |
| `settings.network.link` | Settings › Network | Paramètres › Réseau |
| `net.target.updates` | Updates | Mises à jour |
| `net.target.models` | Voice models | Modèles vocaux |
| `net.target.claude` | Claude | Claude |
| `net.ok` | Connected | Connecté |
| `net.err.proxy_refused` | The proxy refused the connection. | Le proxy a refusé la connexion. |
| `net.err.proxy_auth` | The proxy asks for a username and password. | Le proxy demande un nom d'utilisateur et un mot de passe. |
| `net.err.ntlm` | The proxy asks for Windows sign-in, which Acta cannot do yet. Ask IT for a proxy that allows it, or set one above. | Le proxy demande la connexion Windows, qu'Acta ne sait pas encore faire. Demandez à votre service informatique un proxy qui le permette, ou réglez-en un ci-dessus. |
| `net.err.ntlm_elsewhere` | The proxy asks for Windows sign-in, which Acta cannot do yet. Ask IT for a proxy that allows it, or set one in {settings}. | Le proxy demande la connexion Windows, qu'Acta ne sait pas encore faire. Demandez à votre service informatique un proxy qui le permette, ou réglez-en un dans {settings}. |
| `net.err.cert` | The certificate is not trusted (issued by {issuer}). | Le certificat n'est pas reconnu (émis par {issuer}). |
| `net.err.dns` | {host} could not be found. | {host} est introuvable. |
| `net.err.timeout` | No answer after {s} s. | Pas de réponse après {s} s. |
| `net.err.other` | {reason} | {reason} |
| `settings.about` | About | À propos |
| `settings.release_notes` | Release notes | Notes de version |
| `settings.licences` | Licences | Licences |
| `settings.licences.hint` | JetBrains Mono under the SIL Open Font License, Lucide under ISC. | JetBrains Mono sous licence SIL Open Font License, Lucide sous licence ISC. |
| `settings.licences.hint_linux` | Inter and JetBrains Mono under the SIL Open Font License, Lucide under ISC. | Inter et JetBrains Mono sous licence SIL Open Font License, Lucide sous licence ISC. |
| `statusbar.not_set_up` | Claude Code: not set up | Claude Code : non configuré |
| `statusbar.not_found` | Claude Code: not found | Claude Code : introuvable |
| `statusbar.ready` | Claude Code: ready | Claude Code : prêt |
| `statusbar.last_wrote` | Last wrote {when} in {topic} | Dernière écriture {when} dans {topic} |
| `statusbar.version` | Acta {version} | Acta {version} |
| `status.claude.missing` | Claude Code: not installed | Claude Code : non installé |
| `zoom.status` | Zoom {value} | Zoom {value} |
| `zoom.status.tip` | Reset to 100% | Revenir à 100 % |
| `zoom.limited` | You chose {chosen}. {applied} is the most this window can show. | Vous avez choisi {chosen}. Cette fenêtre ne peut pas afficher plus de {applied}. |
| `status.claude.signed_out` | Claude Code: not signed in | Claude Code : non connecté |
| `update.ready` | Restart to update | Redémarrer pour mettre à jour |
| `update.done` | Updated to {version} | Mise à jour {version} installée |
| `update.failed` | Update failed | Échec de la mise à jour |
| `update.manual` | Download manually | Télécharger manuellement |
| `updater.checking` | Checking for updates... | Recherche de mises à jour... |
| `updater.downloading` | Downloading update... | Téléchargement de la mise à jour... |
| `updater.restarting` | Restarting... | Redémarrage... |
| `export.title` | Back up | Sauvegarder |
| `export.scope.all` | Everything | Tout |
| `export.scope.project` | This project | Ce projet |
| `export.include_files` | Include attached files ({size}) | Inclure les fichiers joints ({size}) |
| `export.too_large` | With its files this backup would be about {size}, more than an import can read ({limit}). Back up without files: their names and sizes stay. | Avec ses fichiers, cette sauvegarde ferait environ {size}, plus qu'un import ne peut en lire ({limit}). Sauvegardez sans les fichiers : leurs noms et tailles sont conservés. |
| `export.passphrase` | Passphrase | Phrase secrète |
| `export.passphrase.repeat` | Repeat the passphrase | Répétez la phrase secrète |
| `export.passphrase.short` | At least {n} characters | Au moins {n} caractères |
| `export.passphrase.weak` | Weak: a longer passphrase is safer | Faible : une phrase plus longue est plus sûre |
| `export.passphrase.fair` | Fair: a few more words make it strong | Moyenne : quelques mots de plus la rendent solide |
| `export.passphrase.strong` | Strong | Solide |
| `export.passphrase.mismatch` | The two passphrases differ. | Les deux phrases secrètes diffèrent. |
| `export.passphrase.lost` | Acta cannot recover a lost passphrase. | Acta ne peut pas retrouver une phrase secrète perdue. |
| `export.vault_included` | The vault is included, still sealed. This backup's passphrase opens it. | Les accès sont inclus, toujours scellés. La phrase secrète de cette sauvegarde les ouvre. |
| `export.vault_opens_recovery` | The vault is included, still sealed: only your recovery key opens it. | Les accès sont inclus, toujours scellés : seule votre clé de récupération les ouvre. |
| `export.vault_opens_master` | The vault is included, still sealed: only your master password opens it. | Les accès sont inclus, toujours scellés : seul votre mot de passe principal les ouvre. |
| `export.vault_unlock_hint` | Unlock the vault so that this backup's passphrase opens it too. | Déverrouillez les accès pour que la phrase secrète de cette sauvegarde les ouvre aussi. |
| `export.choose` | Save backup... | Enregistrer la sauvegarde... |
| `export.done` | Backed up {n} project to {file}. · Backed up {n} projects to {file}. | {n} projet sauvegardé dans {file}. · {n} projets sauvegardés dans {file}. |
| `export.show` | Show in folder | Afficher dans le dossier |
| `export.suggest` | Everything is on this computer only. A backup is your copy if the keychain is lost. | Tout est sur cet ordinateur uniquement. Une sauvegarde est votre copie si le trousseau est perdu. |
| `handover.title` | Hand over topics | Transmettre des sujets |
| `handover.body` | Tick what your colleague takes over. The file is a copy, opened in their Acta with Import; nothing changes here. The vault, working folders and trash are left out. | Cochez ce que votre collègue reprend. Le fichier est une copie, à ouvrir dans son Acta avec Importer ; rien ne change ici. Les accès, les dossiers de travail et la corbeille n'en font pas partie. |
| `handover.count` | {n} topic selected · {n} topics selected | {n} sujet sélectionné · {n} sujets sélectionnés |
| `handover.count.epics` | {n} epic selected · {n} epics selected | {n} epic sélectionné · {n} epics sélectionnés |
| `handover.whole.one` | {count}, with {epic} as a whole | {count}, avec {epic} en entier |
| `handover.whole.many` | {count}, with {n} epics as a whole | {count}, avec {n} epics en entier |
| `handover.whole.note` | A whole epic also brings its notes, questions, knowledge and files. | Un epic entier inclut ses notes, questions, connaissances et fichiers. |
| `handover.empty` | This project has no topic to hand over. | Ce projet n'a aucun sujet à transmettre. |
| `handover.apart` | Give your colleague the passphrase separately: say it, or send it another way than the file. | Donnez la phrase secrète séparément : dites-la, ou envoyez-la autrement que le fichier. |
| `handover.choose` | Save handover... | Enregistrer la transmission... |
| `handover.done` | Saved the handover of {n} topic to {file}. · Saved the handover of {n} topics to {file}. | Transmission de {n} sujet enregistrée dans {file}. · Transmission de {n} sujets enregistrée dans {file}. |
| `handover.done.epics` | Saved the handover of {n} epic to {file}. · Saved the handover of {n} epics to {file}. | Transmission de {n} epic enregistrée dans {file}. · Transmission de {n} epics enregistrée dans {file}. |
| `handover.too_large` | With its files this handover would be about {size}, more than an import can read ({limit}). Untick some topics, then save again. | Avec ses fichiers, cette transmission ferait environ {size}, plus qu'un import ne peut en lire ({limit}). Décochez des sujets, puis enregistrez de nouveau. |
| `import.title` | Import "{file}" | Importer « {file} » |
| `import.meta` | Backed up {date} · format {n} · {projects} (`count.projects`) | Sauvegardé le {date} · format {n} · {projects} |
| `import.into` | Into | Dans |
| `import.into.own` | Its own project, {project} | Son propre projet, {project} |
| `import.into.own_here` | {project}, already here | {project}, déjà présent |
| `import.created` | Created | Créés |
| `import.updated` | Updated | Mis à jour |
| `import.skipped` | Skipped | Ignorés |
| `import.kind.projects` | Projects | Projets |
| `import.kind.epics` | Epics | Epics |
| `import.kind.topics` | Topics | Sujets |
| `import.kind.entries` | Entries | Entrées |
| `import.kind.notes` | Notes | Notes |
| `import.kind.documents` | Documents | Documents |
| `import.kind.memories` | Memories | Mémoires |
| `import.kind.files` | Attached files | Fichiers joints |
| `import.kind.vault` | Vault entries | Accès |
| `import.safe` | Nothing will be deleted. Skipped records are the same as Acta's, or older. | Rien ne sera supprimé. Les éléments ignorés sont identiques à ceux d'Acta, ou plus anciens. |
| `import.revives` | {n} record comes back from the trash: the file adds to it. · {n} records come back from the trash: the file adds to them. | {n} élément revient de la corbeille : le fichier le complète. · {n} éléments reviennent de la corbeille : le fichier les complète. |
| `import.vault_new` | The vault comes with this backup, opened by its passphrase. You set up Windows Hello for it next. | Les accès viennent avec cette sauvegarde, ouverts par sa phrase secrète. Vous configurerez ensuite Windows Hello pour eux. |
| `import.vault_new_master` | The vault comes with this backup, opened by its passphrase. Its master password is the one in use when the backup was made. | Les accès viennent avec cette sauvegarde, ouverts par sa phrase secrète. Leur mot de passe principal est celui en vigueur quand elle a été faite. |
| `import.vault_new_choose` | The vault comes with this backup, opened by its passphrase. You choose a master password for it next. | Les accès viennent avec cette sauvegarde, ouverts par sa phrase secrète. Vous choisissez ensuite leur mot de passe principal. |
| `import.vault_new_recovery` | The vault comes with this backup, locked: its recovery key opens it. | Les accès viennent avec cette sauvegarde, verrouillés : leur clé de récupération les ouvre. |
| `import.vault_new_locked_master` | The vault comes with this backup, locked: the master password in use when the backup was made opens it. | Les accès viennent avec cette sauvegarde, verrouillés : le mot de passe principal en vigueur quand elle a été faite les ouvre. |
| `import.vault_same` | Vault entries merge with yours and open as the rest of your vault does. | Les accès de la sauvegarde se fusionnent avec les vôtres et s'ouvrent comme vos autres accès. |
| `import.vault_other` | {n} vault entry comes from another vault. Acta re-seals it into yours with this backup's passphrase. · {n} vault entries come from another vault. Acta re-seals them into yours with this backup's passphrase. | {n} accès vient d'un autre Acta. Acta le scelle à nouveau parmi les vôtres avec la phrase secrète de cette sauvegarde. · {n} accès viennent d'un autre Acta. Acta les scelle à nouveau parmi les vôtres avec la phrase secrète de cette sauvegarde. |
| `import.vault_other_unlock` | {n} vault entry comes from another vault. Unlock the vault after the import to re-seal it into yours with this backup's passphrase. · {n} vault entries come from another vault. Unlock the vault after the import to re-seal them into yours with this backup's passphrase. | {n} accès vient d'un autre Acta. Déverrouillez vos accès après l'import pour le sceller à nouveau parmi les vôtres avec la phrase secrète de cette sauvegarde. · {n} accès viennent d'un autre Acta. Déverrouillez vos accès après l'import pour les sceller à nouveau parmi les vôtres avec la phrase secrète de cette sauvegarde. |
| `import.vault_other_locked` | {n} vault entry comes from another vault. It stays locked until you give that vault's recovery key or master password. · {n} vault entries come from another vault. They stay locked until you give that vault's recovery key or master password. | {n} accès vient d'un autre Acta. Il reste verrouillé jusqu'à ce que vous donniez la clé de récupération ou le mot de passe principal de cet autre Acta. · {n} accès viennent d'un autre Acta. Ils restent verrouillés jusqu'à ce que vous donniez la clé de récupération ou le mot de passe principal de cet autre Acta. |
| `import.show_changes` | Show what changes | Afficher ce qui change |
| `import.change.new` | new | nouveau |
| `import.change.renamed` | renamed from {old} | renommé, avant : {old} |
| `import.change.status` | now {status} | désormais {status} |
| `import.change.state` | current state updated | état actuel mis à jour |
| `import.change.description` | description updated | description mise à jour |
| `import.change.due` | due date changed | échéance modifiée |
| `import.change.report` | Report to changed | « À rapporter à » modifié |
| `import.change.entries` | {n} new entry · {n} new entries | {n} nouvelle entrée · {n} nouvelles entrées |
| `import.change.questions` | {n} new question · {n} new questions | {n} nouvelle question · {n} nouvelles questions |
| `import.change.notes` | {n} new note · {n} new notes | {n} nouvelle note · {n} nouvelles notes |
| `import.change.knowledge` | {n} new document or memory · {n} new documents or memories | {n} nouveau document ou mémoire · {n} nouveaux documents ou mémoires |
| `import.change.files` | {n} new file · {n} new files | {n} nouveau fichier · {n} nouveaux fichiers |
| `import.change.transcripts` | {n} new transcript · {n} new transcripts | {n} nouvelle transcription · {n} nouvelles transcriptions |
| `import.change.contacts` | {n} new contact · {n} new contacts | {n} nouveau contact · {n} nouveaux contacts |
| `import.change.entries_changed` | {n} entry changed · {n} entries changed | {n} entrée modifiée · {n} entrées modifiées |
| `import.change.questions_changed` | {n} question changed · {n} questions changed | {n} question modifiée · {n} questions modifiées |
| `import.change.knowledge_changed` | {n} document or memory changed · {n} documents or memories changed | {n} document ou mémoire modifié · {n} documents ou mémoires modifiés |
| `import.change.elsewhere` | Elsewhere in the project: {changes} | Ailleurs dans le projet : {changes} |
| `import.confirm` | Import | Importer |
| `import.done` | Imported: {created}, {updated}. A snapshot from before the import is kept. (`import.count.*`) | Import terminé : {created}, {updated}. Un instantané d'avant l'import est conservé. |
| `import.count.created` | {n} created | {n} créé · {n} créés |
| `import.count.updated` | {n} updated | {n} mis à jour |
| `import.folders` | {n} working folder was not found on this computer. Locate it from its project, epic or topic. · {n} working folders were not found on this computer. Locate each one from its project, epic or topic. | {n} dossier de travail est introuvable sur cet ordinateur. Localisez-le depuis son projet, son epic ou son sujet. · {n} dossiers de travail sont introuvables sur cet ordinateur. Localisez chacun depuis son projet, son epic ou son sujet. |
| `import.network_folders` | {n} working folder on a network path was left out. Add it again from its project, epic or topic. · {n} working folders on a network path were left out. Add each one again from its project, epic or topic. | {n} dossier de travail sur un chemin réseau a été écarté. Ajoutez-le de nouveau depuis son projet, son epic ou son sujet. · {n} dossiers de travail sur un chemin réseau ont été écartés. Ajoutez chacun de nouveau depuis son projet, son epic ou son sujet. |
| `import.files_missing` | {n} file was not in the backup. · {n} files were not in the backup. | {n} fichier n'était pas dans la sauvegarde. · {n} fichiers n'étaient pas dans la sauvegarde. |
| `import.recovered_manual` | Commit modes come back as Manual: set them again in each folder's settings. | Les modes de commit reviennent en Manuel : redéfinissez-les dans les réglages de chaque dossier. |
| `import.newer` | This file was made by a newer Acta (format {n}). Update Acta, then import it. | Ce fichier a été créé par une version plus récente d'Acta (format {n}). Mettez Acta à jour, puis importez-le. |
| `import.not_acta` | This is not an Acta backup. | Ce n'est pas une sauvegarde Acta. |
| `import.too_large` | This file is too large to import ({size}). The limit is {limit}. Back up one project at a time, then import each backup. | Ce fichier est trop volumineux pour être importé ({size}). La limite est de {limit}. Sauvegardez un projet à la fois, puis importez chaque sauvegarde. |
| `import.wrong_passphrase` | Wrong passphrase. | Phrase secrète incorrecte. |
| `import.damaged` | This backup is damaged or incomplete. Nothing was imported. | Cette sauvegarde est endommagée ou incomplète. Rien n'a été importé. |
| `import.open` | Open | Ouvrir |
| `imports.restoring` | Restoring… | Restauration… |
| `imports.restored` | Import {id} restored. | Import {id} restauré. |
| `imports.restored.unlinked` | The folder stays unlinked: it now belongs to {project}. | Le dossier reste détaché : il appartient désormais au projet {project}. |
| `imports.restored.unlinked_gone` | The folder stays unlinked. | Le dossier reste détaché. |
| `imports.restored.values` | The {n} value the undo put back stays as it is. · The {n} values the undo put back stay as they are. | La valeur rétablie par l’annulation reste telle quelle ({n}). · Les {n} valeurs rétablies par l’annulation restent telles quelles. |
| `imports.restored.settings` | The folder’s settings for Claude Code could not be written. | Les réglages du dossier pour Claude Code n’ont pas pu être écrits. |
| `reset.title` | Reset Acta? | Réinitialiser Acta ? |
| `reset.body` | Erases everything in Acta. This cannot be undone. | Efface tout ce que contient Acta. C'est irréversible. |
| `reset.kept` | The snapshots go too. Your settings, layout and voice models stay. | Les instantanés aussi. Vos réglages, votre disposition et les modèles vocaux sont conservés. |
| `reset.backup` | Back up first... | Sauvegarder d'abord... |
| `reset.sign_out` | Also sign out of the chat and browser | Me déconnecter aussi du chat et du navigateur |
| `reset.voice_models` | Also delete the voice models | Supprimer aussi les modèles vocaux |
| `reset.type` | Type {word} to confirm | Tapez {word} pour confirmer |
| `reset.word` | reset | réinitialiser |
| `reset.confirm` | Reset Acta | Réinitialiser Acta |
| `reset.anyway` | Reset anyway | Réinitialiser quand même |
| `reset.unreachable` | {n} folder could not be reached; it keeps Acta's settings for Claude Code. · {n} folders could not be reached; they keep Acta's settings for Claude Code. | {n} dossier est injoignable ; il garde les réglages d'Acta pour Claude Code. · {n} dossiers sont injoignables ; ils gardent les réglages d'Acta pour Claude Code. |
| `reset.failed` | Acta could not reset: a Claude Code session still uses its data. Close Claude Code, then reset again. | Acta n'a pas pu se réinitialiser : une session Claude Code utilise encore ses données. Fermez Claude Code, puis recommencez. |
| `trash.hint` | Deleted things stay here for 30 days. | Les éléments supprimés restent ici 30 jours. |
| `trash.by` | by {author} | par {author} |
| `trash.project_content` | {topics}, {notes} (`count.topics`, `count.notes`) | {topics}, {notes} |
| `trash.restored` | Item restored. | Élément restauré. |
| `trash.days` | {n} day left · {n} days left | {n} jour restant · {n} jours restants |
| `trash.empty` | Trash is empty. | La corbeille est vide. |
| `trash.merged_into` | Merged into {name} | Fusionné avec : {name} |
| `trash.kept_named` | Kept: still named in {n} place · Kept: still named in {n} places | Conservé : encore cité à {n} endroit · Conservé : encore cité à {n} endroits |
| `trash.selected` | {n} selected | {n} sélectionné · {n} sélectionnés |
| `trash.delete_selected` | Delete permanently... | Supprimer définitivement... |
| `trash.empty_all` | Empty trash... | Vider la corbeille... |
| `trash.restored_n` | {n} item restored. · {n} items restored. | {n} élément restauré. · {n} éléments restaurés. |
| `trash.confirm_title` | Delete {n} item permanently? · Delete {n} items permanently? | Supprimer définitivement {n} élément ? · Supprimer définitivement {n} éléments ? |
| `trash.confirm_empty_title` | Empty the trash? | Vider la corbeille ? |
| `trash.confirm_body` | They are removed from Acta's database now and cannot be restored. | Ils sont retirés dès maintenant de la base de données d'Acta et ne pourront pas être restaurés. |
| `trash.confirm_held` | Snapshots made before now still hold them until they are replaced. | Les instantanés déjà pris les gardent jusqu'à leur remplacement. |
| `trash.confirm_project` | {n} project with {content} · {n} projects with {content} | {n} projet avec {content} · {n} projets avec {content} |
| `trash.confirm_delete` | Delete permanently | Supprimer définitivement |
| `trash.delete_failed` | Could not delete. The database is busy; try again. | Suppression impossible. La base de données est occupée ; réessayez. |
| `trash.kept_tip` | Still named in Acta, so it cannot be deleted. | Encore cité dans Acta : il ne peut pas être supprimé. |
| `trash.kept_live` | Kept: holds live records | Conservé : contient des éléments actifs |
| `trash.import` | Import {id}, {records} | Import {id}, {records} |
| `trash.import_first` | Restore {id} first: this import adds to it. | Restaurez d'abord {id} : cet import le complète. |
| `trash.import_rebound` | {id} has imported the same things since. Undo it first. | {id} a importé les mêmes éléments depuis. Annulez-le d'abord. |
| `trash.confirm_import` | {n} import with {content} · {n} imports with {content} | {n} import avec {content} · {n} imports avec {content} |
| `trash.confirm_import_empty` | {n} import, with nothing left in it · {n} imports, with nothing left in them | {n} import, qui ne contient plus rien · {n} imports, qui ne contiennent plus rien |
| `trash.import_holds` | To delete it permanently, also select the {n} record deleted before the undo: {ids}. · To delete it permanently, also select the {n} records deleted before the undo: {ids}. | Pour le supprimer définitivement, sélectionnez aussi l’élément supprimé avant l’annulation : {ids}. · Pour le supprimer définitivement, sélectionnez aussi les {n} éléments supprimés avant l’annulation : {ids}. |
| `trash.confirm_separate` | This includes {n} record deleted separately. · This includes {n} records deleted separately. | Cela comprend {n} élément supprimé séparément. · Cela comprend {n} éléments supprimés séparément. |
| `trash.kept_live_tip` | Restore it: it holds records that are not in the trash. | À restaurer : il contient des éléments qui ne sont pas dans la corbeille. |
| `trash.parent_first` | Restore {what} first | Restaurez d'abord {what} |
| `trash.not_restored` | {n} item not restored: what holds it is still in the trash. · {n} items not restored: what holds them is still in the trash. | {n} élément non restauré : ce qui le contient est encore dans la corbeille. · {n} éléments non restaurés : ce qui les contient est encore dans la corbeille. |
| `cmd.trash_restore` | Restore selected | Restaurer la sélection |
| `cmd.trash_delete` | Delete selected permanently... | Supprimer définitivement la sélection... |
| `cmd.trash_empty` | Empty trash... | Vider la corbeille... |
| `snapshot.daily` | Daily | Quotidien |
| `snapshot.weekly` | Weekly | Hebdomadaire |
| `snapshot.before_update` | Before update to {version} | Avant la mise à jour vers {version} |
| `snapshot.before_import` | Before import | Avant l'import |
| `snapshot.before_restore` | Before restore | Avant la restauration |
| `snapshot.confirm` | Restore and restart | Restaurer et redémarrer |
| `snapshot.title` | Restore from snapshot | Restaurer depuis un instantané |
| `snapshot.body` | Acta will restart with its data as of {datetime}. Everything as it is now is saved as a snapshot first, so you can come back. | Acta redémarrera avec ses données du {datetime}. La situation actuelle est d'abord enregistrée dans un instantané : vous pourrez y revenir. |
| `snapshot.restored` | Restored the snapshot from {datetime}. | Instantané du {datetime} restauré. |
| `snapshot.migration` | The update to {version} could not convert the database. Acta put back the snapshot from just before; nothing was lost. | La mise à jour vers {version} n'a pas pu convertir la base de données. Acta a restauré l'instantané pris juste avant ; rien n'a été perdu. |
| `snapshot.size` | {size} MB | {size} Mo |
| `keyloss.title` | Acta cannot open its database | Acta ne peut pas ouvrir sa base de données |
| `keyloss.body` | The database is on this computer and intact, but its key is missing from {keychain}. (`keychain.*`) This usually follows a system reinstall, a new user profile or a move to another machine. | La base de données est sur cet ordinateur et intacte, mais sa clé est absente {keychain}. Cela arrive généralement après une réinstallation du système, la création d'un nouveau profil utilisateur ou un changement de machine. |
| `keyloss.body.m` | The database is on this computer and intact, but its key file is missing from Acta's data folder. This usually follows a restore from a backup that left it out, a new user profile or a move to another machine. | La base de données est sur cet ordinateur et intacte, mais son fichier de clé manque dans le dossier de données d'Acta. Cela suit en général une restauration de sauvegarde qui l'a omis, un nouveau profil utilisateur ou un changement de machine. |
| `keyloss.body.unreadable` | Acta found its key, but the database cannot be read with it: the file may be damaged, or the key belongs to another database. This can follow a disk error or a copy of the file from another computer. | Acta a trouvé sa clé, mais elle ne permet pas de lire la base de données : le fichier est peut-être endommagé, ou la clé appartient à une autre base. Cela peut suivre une erreur de disque ou une copie du fichier depuis un autre ordinateur. |
| `keychain.w` | Windows Credential Manager | du Gestionnaire d'identification Windows |
| `keychain.m` | the macOS Keychain | du trousseau macOS |
| `keychain.l` | the Secret Service keyring | du service Secret Service |
| `keyloss.untouched` | Acta has not changed the file: | Acta n'a pas modifié le fichier : |
| `keyloss.import` | Import a backup... | Importer une sauvegarde... |
| `keyloss.limit` | Without the key or a backup, the content cannot be read. You can start empty; the file is kept as {file}. | Sans la clé ni sauvegarde, le contenu ne peut pas être lu. Vous pouvez repartir de zéro ; le fichier est conservé sous le nom {file}. |
| `keyloss.limit.snapshot` | Acta can still read its snapshot from {datetime}. Going back to it loses what was written since. You can also start empty. Either way, the file is kept as {file}. | Acta peut encore lire son instantané du {datetime}. Y revenir fait perdre ce qui a été écrit depuis. Vous pouvez aussi repartir de zéro. Dans les deux cas, le fichier est conservé sous le nom {file}. |
| `keyloss.snapshot` | Go back to the snapshot | Revenir à l'instantané |
| `keyloss.in_use` | A {agent} session still uses Acta's data. Close {agent}, then try again. | Une session {agent} utilise encore les données d'Acta. Fermez {agent}, puis réessayez. |
| `keyloss.in_use.several` | An agent session still uses Acta's data. Close it, then try again. | Une session d'agent utilise encore les données d'Acta. Fermez-la, puis réessayez. |
| `keyloss.start_empty` | Start empty | Repartir de zéro |
| `openfail.title` | Acta could not open its database | Acta n'a pas pu ouvrir sa base de données |
| `start_failed.title` | Acta could not start | Acta n’a pas pu démarrer |
| `start_failed.text` | Open Acta again. If that changes nothing, its log says why: {file} | Rouvrez Acta. Si rien ne change, son journal dit pourquoi : {file} |
| `page.deleted` | This is no longer in Acta. | Cet élément n’est plus dans Acta. |
| `openfail.body` | Something on this computer kept Acta from reading its data. Nothing was changed. Try again; if it keeps failing, the log in the data folder says what failed. | Quelque chose sur cet ordinateur empêche Acta de lire ses données. Rien n'a été modifié. Réessayez ; si l'échec se répète, le journal du dossier de données indique la cause. |
| `openfail.nodir` | Acta could not find where to keep its data on this computer. | Acta ne trouve pas où conserver ses données sur cet ordinateur. |
| `openfail.read_only` | Acta cannot write in its data folder, {folder}. Its disk may be read-only, or the folder may belong to someone else. | Acta ne peut pas écrire dans son dossier de données, {folder}. Son disque est peut-être en lecture seule, ou le dossier appartient à quelqu'un d'autre. |
| `openfail.show_log` | Show the log | Afficher le journal |
| `damaged.title` | Acta's database is damaged | La base de données d'Acta est endommagée |
| `damaged.body` | Part of it cannot be read, so some lists may look empty. Restart Acta to check the whole file and see what can be recovered. | Une partie ne peut pas être lue : des listes peuvent paraître vides. Redémarrez Acta pour vérifier tout le fichier et voir ce qui peut être récupéré. |
| `damaged.restart` | Restart and check | Redémarrer et vérifier |
| `damaged.later` | Later | Plus tard |
| `firstrun.title` | Start with a project | Commencez par un projet |
| `firstrun.body` | A project is what you work on with Claude Code. Acta keeps its topics, decisions and notes. Start from a folder you have, or from a name alone. | Un projet, c’est ce sur quoi vous travaillez avec Claude Code. Acta en garde les sujets, les décisions et les notes. Partez d’un dossier que vous avez, ou d’un simple nom. |
| `firstrun.name` | Without a folder… | Sans dossier… |
| `firstrun.choose` | Choose a folder | Choisir un dossier |
| `firstrun.then` | Then | Ensuite |
| `firstrun.step1` | Set up Claude Code | Configurer Claude Code |
| `firstrun.step2` | Capture a first note | Saisir une première note |
| `firstrun.step3` | Start Claude Code | Démarrer Claude Code |
| `shortcuts.filter` | Filter shortcuts | Filtrer les raccourcis |
| `shortcuts.none` | No shortcut matches "{query}". | Aucun raccourci ne correspond à « {query} ». |
| `shortcuts.group.lists` | Lists and tree | Listes et arborescence |
| `shortcuts.group.editors` | Editors | Éditeurs |
| `shortcuts.group.terminal` | Terminal and chat | Terminal et chat |
| `shortcuts.palette` | Command palette | Palette de commandes |
| `shortcuts.next_tab` | Next tab | Onglet suivant |
| `shortcuts.previous_tab` | Previous tab | Onglet précédent |
| `shortcuts.focus_projects` | Focus Projects | Aller aux projets |
| `shortcuts.focus_page` | Focus the page area | Aller à la zone des pages |
| `shortcuts.focus_terminal` | Focus the terminal | Aller au terminal |
| `shortcuts.focus_chat` | Focus the chat | Aller au chat |
| `shortcuts.list.move` | Move the cursor | Déplacer le curseur |
| `shortcuts.list.ends` | First or last row | Première ou dernière ligne |
| `shortcuts.list.fold` | Collapse or expand | Replier ou déplier |
| `shortcuts.list.preview` | Preview, focus stays in the list | Aperçu, le focus reste dans la liste |
| `shortcuts.list.status` | Set status, then 1 to 6 | Changer le statut, puis 1 à 6 |
| `shortcuts.list.reorder` | Move up or down | Monter ou descendre |
| `shortcuts.list.menu` | Open the menu | Ouvrir le menu |
| `shortcuts.editor.save` | Save the editor in focus | Enregistrer l'éditeur actif |
| `shortcuts.editor.cancel` | Cancel the edit | Annuler la modification |
| `view.agent_browser` | Agent browser | Navigateur de l'agent |
| `browser.address` | Address | Adresse |
| `browser.idle.title` | Claude Code's browser | Le navigateur de Claude Code |
| `browser.idle.body` | Claude Code opens pages here: your dev server, or sites you signed into here. It never opens claude.ai and never types passwords. | Claude Code ouvre ses pages ici : votre serveur de développement, ou les sites auxquels vous vous êtes connecté ici. Il n'ouvre jamais claude.ai et ne saisit jamais de mot de passe. |
| `browser.starting` | Starting the browser... | Démarrage du navigateur... |
| `browser.hidden` | The browser is hidden while this is open. | Le navigateur est masqué tant que ceci est ouvert. |
| `browser.stop` | Stop Claude Code | Arrêter Claude Code |
| `browser.resume` | Resume | Reprendre |
| `browser.stopped` | Stopped. Claude Code is told to ask you before it continues. | Arrêté. Claude Code doit vous demander avant de continuer. |
| `browser.handoff` | Claude Code asks you: {message} | Claude Code vous demande : {message} |
| `browser.done` | Done | Terminé |
| `browser.driver` | driven by {session} | piloté par {session} |
| `browser.driver.unnamed` | driven by Claude Code | piloté par Claude Code |
| `browser.act.opened` | Claude Code opened {target} | Claude Code a ouvert {target} |
| `browser.act.reloaded` | Claude Code reloaded the page | Claude Code a rechargé la page |
| `browser.act.back` | Claude Code went back | Claude Code est revenu en arrière |
| `browser.act.forward` | Claude Code went forward | Claude Code est allé en avant |
| `browser.act.clicked` | Claude Code clicked {target} | Claude Code a cliqué sur {target} |
| `browser.act.typed` | Claude Code typed into {target} | Claude Code a saisi du texte dans {target} |
| `browser.act.screenshot` | Claude Code took a screenshot | Claude Code a pris une capture d'écran |
| `browser.act.waiting` | Claude Code is waiting for you | Claude Code vous attend |
| `browser.clear` | Clear browser data... | Effacer les données du navigateur... |
| `browser.clear.title` | Clear the browser's data? | Effacer les données du navigateur ? |
| `browser.clear.body` | This deletes the cookies and site data of Acta's browser from this computer: you are signed out of every site you signed into there. | Cela supprime de cet ordinateur les cookies et les données de site du navigateur d'Acta : vous êtes déconnecté de tous les sites auxquels vous vous y étiez connecté. |
| `browser.clear.confirm` | Clear data | Effacer les données |
| `browser.clear_failed` | The browser data could not be deleted. Close what may use it and try again. | Les données du navigateur n'ont pas pu être supprimées. Fermez ce qui peut les utiliser et réessayez. |
| `browser.refused.title` | Acta did not start its browser | Acta n'a pas démarré son navigateur |
| `browser.refused.body` | A debugging port or another WebView2 override is configured for Acta (a WebView2 policy, an environment variable or a DevToolsActivePort file). It could let another program control or read the browser. Remove it, then try again. | Un port de débogage ou un autre réglage WebView2 est configuré pour Acta (une stratégie WebView2, une variable d'environnement ou un fichier DevToolsActivePort). Il pourrait permettre à un autre programme de piloter ou de lire le navigateur. Supprimez-le, puis réessayez. |
| `browser.runtime.title` | The agent browser needs WebView2 | Le navigateur de l'agent a besoin de WebView2 |
| `browser.runtime.body` | WebView2 is not installed, so the browser cannot start. Everything else works. | WebView2 n'est pas installé : le navigateur ne peut pas démarrer. Tout le reste fonctionne. |
| `browser.failed.title` | The browser could not be started | Le navigateur n'a pas pu être démarré |
| `browser.pipe.taken` | Claude Code cannot reach this browser: another copy of Acta, or another program, already serves it. Close it and restart Acta. | Claude Code ne peut pas joindre ce navigateur : une autre copie d'Acta, ou un autre programme, le sert déjà. Fermez-le et redémarrez Acta. |
| `browser.pipe.failed` | Claude Code cannot reach this browser. Restart Acta; the log says why. | Claude Code ne peut pas joindre ce navigateur. Redémarrez Acta ; le journal indique pourquoi. |
| `browser.devtools` | Open developer tools | Ouvrir les outils de développement |
| `cmd.browser_devtools` | Agent browser: Open developer tools | Navigateur de l'agent : ouvrir les outils de développement |
| `tool.owner` | {level} {id} {title} | {level} {id} {title} |
| `tool.claude_n` | Claude {n} | Claude {n} |
| `tool.chat_n` | Chat {n} | Chat {n} |
| `tool.browser_n` | Browser {n} | Navigateur {n} |
| `tool.browser_for` | Browser for Claude {n} | Navigateur de Claude {n} |
| `tool.driven_by` | driven by Claude {n} | piloté par Claude {n} |
| `tool.claude_start` | Start Claude Code here | Démarrer Claude Code ici |
| `tool.claude_new` | New Claude Code session here | Nouvelle session Claude Code ici |
| `tool.claude_none` | No Claude Code on this {level_lower} | Pas de Claude Code sur ce {level_lower} · Pas de Claude Code sur cet {level_lower} |
| `tool.claude_none_base` | Starts in a new folder named after this project, made in {folder}, in your home folder. | Démarre dans un nouveau dossier au nom de ce projet, créé dans {folder}, dans votre dossier personnel. |
| `tool.claude_none_body` | Starts in {folder} with what this {level_lower} knows. | Démarre dans {folder} avec ce que sait ce {level_lower}. |
| `tool.no_owner` | Claude Code belongs to a project, an epic or a topic. Open one to start it or see its sessions. | Claude Code appartient à un projet, un epic ou un sujet. Ouvrez-en un pour le démarrer ou voir ses sessions. |
| `tool.chat_new` | New chat here | Nouveau chat ici |
| `tool.browser_new` | New browser here | Nouveau navigateur ici |
| `tool.restart_in` | Restart in {folder} | Redémarrer dans {folder} |
| `tool.limit` | {n} is the most on one page. | {n} au maximum sur une même page. |
| `tool.free` | Claude Code (no project) | Claude Code (sans projet) |
| `tool.free_context` | In your home folder, without Acta's context | Dans votre dossier personnel, sans le contexte d'Acta |
| `tool.free_title` | Claude Code without a project | Claude Code sans projet |
| `tool.free_body` | For work that needs no project: it starts in your home folder and knows nothing about Acta. | Pour un travail sans projet : il démarre dans votre dossier personnel et ne sait rien d'Acta. |
| `tool.free_start` | Start | Démarrer |
| `tool.free_new` | New Claude Code (no project) | Nouveau Claude Code (sans projet) |
| `cmd.claude_restart` | Restart Claude Code | Redémarrer Claude Code |
| `terminal.claude` | Claude | Claude |
| `terminal.waiting` | waiting for you | vous attend |
| `view.sessions` | Claude Code sessions | Sessions Claude Code |
| `sessions.working` | {n} working | {n} au travail |
| `sessions.waiting` | {n} waiting for you · {n} waiting for you | {n} vous attend · {n} vous attendent |
| `sessions.idle` | {n} idle · {n} idle | {n} inactive · {n} inactives |
| `sessions.running` | {n} running · {n} running | {n} en cours · {n} en cours |
| `statusbar.sessions` | Claude Code: {list} | Claude Code : {list} |
| `sessions.state.working` | Working | Au travail |
| `sessions.state.waiting` | Waiting for you | Vous attend |
| `sessions.state.idle` | Idle | Inactive |
| `sessions.since` | since {time} | depuis {time} |
| `sessions.last` | last: {activity} | dernière action : {activity} |
| `sessions.last_tool` | last tool: {tool} | dernier outil : {tool} |
| `sessions.in_acta` | in Acta's terminal | dans le terminal d'Acta |
| `sessions.outside` | in another terminal | dans un autre terminal |
| `sessions.empty` | No Claude Code session is running. | Aucune session Claude Code en cours. |
| `sessions.show_terminal` | Show terminal | Afficher le terminal |
| `sessions.end` | End session | Terminer la session |
| `sessions.here.working` | Claude Code is working here | Claude Code travaille ici |
| `sessions.here.waiting` | Claude Code is waiting for you here | Claude Code vous attend ici |
| `sessions.here.idle` | Claude Code is open here | Claude Code est ouvert ici |
| `sessions.here.many` | {n} Claude Code session here · {n} Claude Code sessions here | {n} session Claude Code ici · {n} sessions Claude Code ici |
| `settings.resume` | Continue the last conversation of each page | Reprendre la dernière conversation de chaque page |
| `settings.flash_waiting` | Flash Acta in the taskbar when a session waits for you | Faire clignoter Acta dans la barre des tâches quand une session vous attend |
| `settings.flash_waiting.hint` | Only while Acta is in the background. | Seulement quand Acta est en arrière-plan. |
| `cmd.resume_on` | Continue the last conversation of each page | Reprendre la dernière conversation de chaque page |
| `cmd.resume_off` | Start a new Claude Code conversation each time | Commencer une nouvelle conversation Claude Code à chaque fois |
| `cmd.flash_on` | Flash Acta in the taskbar when a session waits for you | Faire clignoter Acta dans la barre des tâches quand une session vous attend |
| `cmd.flash_off` | Do not flash Acta when a session waits | Ne pas faire clignoter Acta quand une session attend |
| `usage.five_hour` | 5h {percent} | 5 h {percent} |
| `usage.seven_day` | 7d {percent} | 7 j {percent} |
| `usage.five_hour.tip` | 5-hour limit: {percent} used | Limite sur 5 heures : {percent} utilisés |
| `usage.seven_day.tip` | 7-day limit: {percent} used | Limite sur 7 jours : {percent} utilisés |
| `usage.resets_at` | resets at {time} | réinitialisée à {time} |
| `usage.resets_on` | resets {day} {time} | réinitialisée {day} à {time} |
| `usage.stale` | This window has reset since Claude Code last reported it. | Cette fenêtre a été réinitialisée depuis le dernier relevé de Claude Code. |
| `usage.no_data.tip` | Claude Code reports your plan's limits after the first answer of a session (Pro, Max and Ultra plans), through Acta's status line. | Claude Code signale les limites de votre forfait après la première réponse d'une session (forfaits Pro, Max et Ultra), par la ligne d'état d'Acta. |
| `settings.claude_update` | Update Claude Code when Acta starts | Mettre à jour Claude Code au lancement d'Acta |
| `settings.claude_update.hint` | In the background. A session that is open keeps its version until you restart it. | En arrière-plan. Une session ouverte garde sa version jusqu'à ce que vous la redémarriez. |
| `cmd.claude_update_on` | Update Claude Code when Acta starts | Mettre à jour Claude Code au lancement d'Acta |
| `cmd.claude_update_off` | Leave Claude Code's version alone when Acta starts | Ne pas mettre à jour Claude Code au lancement d'Acta |
| `ready.claude_updated` | Claude Code is updated to {version}. Restart an open session to use it. | Claude Code a été mis à jour vers la version {version}. Redémarrez une session ouverte pour l'utiliser. |
| `settings.usage` | Show plan usage in the status bar | Afficher l'utilisation du forfait dans la barre d'état |
| `cmd.usage_on` | Show plan usage in the status bar | Afficher l'utilisation du forfait dans la barre d'état |
| `cmd.usage_off` | Hide plan usage | Masquer l'utilisation du forfait |
| `settings.setup.title` | Set up Claude Code? | Configurer Claude Code ? |
| `settings.setup.body` | Acta adds its plugin, its status line and permission rules to ~/.claude/settings.json: three let Claude Code use Acta, its browser and its vault without asking, the others stop it reading or editing Acta's own data files. Your own status line still shows first. | Acta ajoute son plugin, sa ligne d'état et des règles d'autorisation à ~/.claude/settings.json : trois permettent à Claude Code d'utiliser Acta, son navigateur et ses accès sans demander, les autres l'empêchent de lire ou de modifier les fichiers de données d'Acta. Votre propre ligne d'état reste affichée en premier. |
| `settings.setup.folders` | It also turns Claude Code's own memory off in {n} folder of {project}. · It also turns Claude Code's own memory off in {n} folders of {project}. | Il désactive aussi la mémoire propre à Claude Code dans {n} dossier de {project}. · Il désactive aussi la mémoire propre à Claude Code dans {n} dossiers de {project}. |
| `settings.setup.confirm` | Set up | Configurer |
| `settings.plugin.hint` | Sessions started in Acta's terminal always load Acta's plugin. To stop that, set "acta@inline": false under enabledPlugins. | Les sessions lancées dans le terminal d'Acta chargent toujours le plugin d'Acta. Pour l'éviter, mettez "acta@inline": false sous enabledPlugins. |

| `md.alert.note` | Note | Remarque |
| `md.alert.tip` | Tip | Conseil |
| `md.alert.important` | Important | Important |
| `md.alert.warning` | Warning | Attention |
| `md.alert.caution` | Caution | Prudence |
| `md.copy_code` | Copy code | Copier le code |
| `md.link_mismatch` | This link goes to {host}, not to the address it shows. | Ce lien mène à {host}, pas à l'adresse qu'il affiche. |
| `md.link_open_host` | Open {host} | Ouvrir {host} |
| `md.image` | Image | Image |
| `md.image_blocked` | Not shown: only files attached in Acta are displayed. | Non affichée : seuls les fichiers joints dans Acta sont affichés. |
| `md.image_missing` | File {id} is not in this project. | Le fichier {id} n'est pas dans ce projet. |
| `md.image_undecodable` | This file cannot be shown as an image. | Ce fichier ne peut pas être affiché comme image. |
| `md.link_blocked` | Not opened: Acta opens only web and e-mail links. | Non ouvert : Acta n'ouvre que les liens web et e-mail. |
| `md.anchor_missing` | No heading “{slug}” on this page | Aucun titre « {slug} » sur cette page |
| `md.open_link` | Open link | Ouvrir le lien |
| `md.copy_link` | Copy link address | Copier l'adresse du lien |
| `md.mod_click` | {mod}+click to open | {mod}+clic pour ouvrir |
| `md.footnote_back` | Back to the text | Retour au texte |
| `md.toggle_stale` | Not changed: Claude Code rewrote this list a moment ago. | Non modifié : Claude Code vient de réécrire cette liste. |
| `md.copy_plain` | Copy as plain text | Copier en texte brut |
| `md.link_placeholder` | Paste or type a link | Collez ou saisissez un lien |
| `md.link_text` | Text | Texte |
| `md.link_open` | Open | Ouvrir |
| `md.link_remove` | Remove link | Retirer le lien |
| `md.link_invalid` | Only web and e-mail links open from Acta. | Seuls les liens web et e-mail s'ouvrent depuis Acta. |
| `md.paste_images_dropped` | Images in the pasted text were left out. Paste or drop them as files. | Les images du texte collé ont été laissées de côté. Collez-les ou déposez-les comme fichiers. |
| `md.turn_into` | Turn into | Transformer en |
| `md.cut` | Cut | Couper |
| `md.copy` | Copy | Copier |
| `md.paste` | Paste | Coller |
| `slash.text` | Text | Texte |
| `cmd.md_bold` | Bold | Gras |
| `cmd.md_italic` | Italic | Italique |
| `cmd.md_code` | Inline code | Code en ligne |
| `cmd.md_strike` | Strikethrough | Barré |
| `cmd.md_link` | Link... | Lien... |
| `cmd.md_paste_plain` | Paste as plain text | Coller en texte brut |
| `cmd.md_source_show` | Show Markdown source | Afficher la source Markdown |
| `cmd.md_source_hide` | Show formatted text | Afficher le texte mis en forme |
| `view.files` | Files | Fichiers |
| `view.commits` | Commits | Commits |
| `files.of.topic` | Folders of topic {name} | Dossiers du sujet {name} |
| `files.of.epic` | Folders of epic {name} | Dossiers de l'epic {name} |
| `files.of.project` | Folders of project {name} | Dossiers du projet {name} |
| `files.no_page` | Open a project, epic or topic to see its files. | Ouvrez un projet, un epic ou un sujet pour voir ses fichiers. |
| `commits.no_page` | Open a project, epic or topic to see its commits. | Ouvrez un projet, un epic ou un sujet pour voir ses commits. |
| `files.no_folder` | No working folder here. | Aucun dossier de travail ici. |
| `files.not_found` | {folder} was not found on this computer. | {folder} est introuvable sur cet ordinateur. |
| `files.status.modified` | Modified | Modifié |
| `files.status.added` | Added | Ajouté |
| `files.status.untracked` | Untracked | Non suivi |
| `files.status.deleted` | Deleted | Supprimé |
| `files.status.renamed` | Renamed from {path} | Renommé depuis {path} |
| `files.status.conflict` | Conflict | Conflit |
| `files.show_ignored` | Show ignored files | Afficher les fichiers ignorés |
| `files.changed_only` | Show changed files only | Afficher seulement les fichiers modifiés |
| `files.no_changes` | No changes in {folder}. | Aucune modification dans {folder}. |
| `files.loading` | Loading... | Chargement... |
| `files.empty_folder` | Empty | Vide |
| `files.read_failed` | Could not read this folder. | Impossible de lire ce dossier. |
| `files.refresh` | Refresh | Actualiser |
| `files.collapse_all` | Collapse all | Tout replier |
| `files.filter_placeholder` | Filter by name | Filtrer par nom |
| `files.matches_more` | {shown} of {n} matches. Keep typing to narrow. | {shown} résultats sur {n}. Continuez à taper pour affiner. |
| `files.no_match` | No file matches “{query}”. | Aucun fichier ne correspond à « {query} ». |
| `files.search_capped` | Searched the first 100,000 files. | Recherche limitée aux 100 000 premiers fichiers. |
| `files.open_default` | Open in default app | Ouvrir avec l'application par défaut |
| `files.no_run` | Acta does not run programs. | Acta n'exécute pas de programmes. |
| `files.copy_relative` | Copy relative path | Copier le chemin relatif |
| `files.mention` | Mention in Claude Code | Mentionner dans Claude Code |
| `files.show_changes` | Show changes | Afficher les modifications |
| `files.history` | Show file history | Afficher l'historique du fichier |
| `files.folder_history` | Show folder history | Afficher l'historique du dossier |
| `files.reveal` | Reveal in Files | Afficher dans la vue Fichiers |
| `folders.browse_files` | Browse files | Parcourir les fichiers |
| `folders.show_commits` | Show commits | Afficher les commits |
| `mention.timeout` | Claude Code was not ready in time. The mention is copied. | Claude Code n'était pas prêt à temps. La mention est copiée. |
| `viewer.lines` | {n} line · {n} lines | {n} ligne · {n} lignes |
| `viewer.binary` | This file is not text Acta can show. | Ce fichier n'est pas du texte qu'Acta peut afficher. |
| `viewer.not_utf8` | This file is not UTF-8 text. | Ce fichier n'est pas du texte UTF-8. |
| `viewer.too_large` | {size} is too large to show here. | Trop volumineux pour être affiché ici : {size}. |
| `viewer.gone` | This file was deleted or moved. | Ce fichier a été supprimé ou déplacé. |
| `viewer.read_failed` | Could not read {name}. {reason} | Impossible de lire {name}. {reason} |
| `viewer.rendered` | Rendered | Rendu |
| `viewer.source` | Source | Source |
| `viewer.find` | Find | Rechercher |
| `viewer.find_none` | No results | Aucun résultat |
| `diff.tab_uncommitted` | {name} · changes | {name} · modifications |
| `diff.prev_change` | Previous change | Modification précédente |
| `diff.next_change` | Next change | Modification suivante |
| `diff.open_current` | Open current version | Ouvrir la version actuelle |
| `diff.first_parent` | Compared with the first parent, {hash}. | Comparé au premier parent, {hash}. |
| `diff.binary` | Binary file, {before} to {after}. | Fichier binaire, de {before} à {after}. |
| `diff.binary_one` | Binary file, {size}. | Fichier binaire, {size}. |
| `diff.binary_short` | binary | binaire |
| `diff.before` | Before | Avant |
| `diff.after` | After | Après |
| `diff.no_content` | No changes in content. | Aucune modification du contenu. |
| `diff.truncated` | Showing the first 5,000 lines of this diff. | Seules les 5 000 premières lignes de ce diff sont affichées. |
| `commits.all_branches` | All branches | Toutes les branches |
| `commits.current_branch` | Current branch ({branch}) | Branche courante ({branch}) |
| `commits.current_commit` | Current commit | Commit courant |
| `commits.filter_placeholder` | Filter by message, author or hash | Filtrer par message, auteur ou hash |
| `commits.path_tip` | Only commits that change {path} | Seulement les commits qui modifient {path} |
| `commits.clear_path` | Clear file filter | Retirer le filtre de fichier |
| `commits.uncommitted` | Uncommitted changes | Modifications non commitées |
| `commits.with_upstream` | {branch} and {upstream} | {branch} et {upstream} |
| `commits.merge` | Merge commit | Commit de fusion |
| `commits.commit` | Commit | Commit |
| `commits.committed_by` | Committed by {name} | Commité par {name} |
| `commits.parents` | Parents | Parents |
| `commits.files_changed` | {n} file changed · {n} files changed | {n} fichier modifié · {n} fichiers modifiés |
| `commits.copy_hash` | Copy hash | Copier le hash |
| `commits.copy_subject` | Copy subject | Copier le titre |
| `commits.only_branch` | Show only this branch | Afficher seulement cette branche |
| `commits.loading` | Loading commits... | Chargement des commits... |
| `commits.more_failed` | Could not load more commits. | Impossible de charger plus de commits. |
| `commits.capped` | Showing the first 100,000 commits. Filter by branch or file to see older ones. | Seuls les 100 000 premiers commits sont affichés. Filtrez par branche ou par fichier pour voir les plus anciens. |
| `commits.no_match` | No commits match. | Aucun commit ne correspond. |
| `commits.clear_filters` | Clear filters | Retirer les filtres |
| `commits.not_repo` | {folder} is not a git repository. | {folder} n'est pas un dépôt git. |
| `commits.empty` | No commits yet. | Aucun commit pour l'instant. |
| `commits.timed_out` | Git took longer than {seconds} s to read the history. | Git a mis plus de {seconds} s à lire l'historique. |
| `commits.failed` | Could not read the history. {message} | Impossible de lire l'historique. {message} |
| `cmd.go_to_file` | Go to file... | Aller au fichier... |
| `cmd.files_folder` | Show files of folder... | Afficher les fichiers du dossier... |
| `cmd.commits_folder` | Show commits of folder... | Afficher les commits du dossier... |
| `cmd.files_ignored_hide` | Hide ignored files | Masquer les fichiers ignorés |
| `cmd.files_all` | Show all files | Afficher tous les fichiers |
| `cmd.files_collapse` | Collapse all folders | Replier tous les dossiers |
| `cmd.files_refresh` | Refresh files | Actualiser les fichiers |
| `cmd.commits_branch` | Filter commits by branch... | Filtrer les commits par branche... |
| `cmd.commits_all` | Show all branches | Afficher toutes les branches |
| `cmd.commits_head` | Go to current commit | Aller au commit courant |
| `cmd.commits_copy_hash` | Copy commit hash | Copier le hash du commit |
| `cmd.viewer_find` | Find in file | Rechercher dans le fichier |
| `cmd.viewer_source` | Show source | Afficher la source |
| `cmd.viewer_rendered` | Show rendered | Afficher le rendu |
| `cmd.diff_next_file` | Next changed file | Fichier modifié suivant |
| `cmd.diff_prev_file` | Previous changed file | Fichier modifié précédent |
| `files.link_outside` | Link to outside the folder. | Lien vers l'extérieur du dossier. |
| `diff.not_downloaded` | Not downloaded in this clone. | Non téléchargé dans ce clone. |
| `folders.open_vscode` | Open in VS Code | Ouvrir dans VS Code |
| `folders.vscode_failed` | VS Code could not be started. | VS Code n'a pas pu être lancé. |
| `viewer.indexing` | Indexing… {n} line so far · Indexing… {n} lines so far | Indexation… {n} ligne pour l'instant · Indexation… {n} lignes pour l'instant |
| `viewer.line_cut` | Line cut | Ligne coupée |
| `viewer.go_to_line` | Go to line | Aller à la ligne |
| `viewer.copy_too_large` | This file is too large to copy ({size}). | Ce fichier est trop volumineux pour être copié ({size}). |
| `viewer.large_markdown` | A large Markdown file: shown as source. | Un gros fichier Markdown : affiché en source. |
| `viewer.show_rendered` | Show rendered (may be slow) | Afficher le rendu (peut être lent) |
| `viewer.image_failed` | This image could not be decoded. | Cette image n'a pas pu être décodée. |
| `diff.open_file` | Open the file | Ouvrir le fichier |
| `transcript.section` | Transcripts | Transcriptions |
| `count.transcripts` | {n} transcript · {n} transcripts | {n} transcription · {n} transcriptions |
| `transcript.add` | Add a transcript | Ajouter une transcription |
| `cmd.transcript_add` | Add a transcript | Ajouter une transcription |
| `transcript.drop_hint` | Paste the transcript here, or drop a file | Collez la transcription ici, ou déposez un fichier |
| `transcript.choose_file` | Choose a file... | Choisir un fichier... |
| `transcript.replace` | Replace | Remplacer |
| `transcript.lines` | {n} line · {n} lines | {n} ligne · {n} lignes |
| `transcript.title` | Title | Titre |
| `transcript.date` | Date | Date |
| `transcript.people` | People | Participants |
| `transcript.default_title` | Meeting {date} | Réunion du {date} |
| `transcript.speakers_found` | In the transcript: {names} | Dans la transcription : {names} |
| `transcript.not_a_contact` | not a contact yet | pas encore un contact |
| `transcript.add_button` | Add | Ajouter |
| `transcript.err_type` | This kind of file can't be read. Use a .vtt, .srt, .txt, .md or .docx file. | Ce type de fichier ne peut pas être lu. Utilisez un fichier .vtt, .srt, .txt, .md ou .docx. |
| `transcript.err_large` | This file is too large: {size}. The limit is {limit}. | Ce fichier est trop volumineux : {size}. La limite est de {limit}. |
| `transcript.err_lines` | This transcript has {n} lines. The limit is {limit}. | Cette transcription compte {n} lignes. La limite est de {limit}. |
| `transcript.err_long` | This transcript is too long to keep in one piece. Split it in two. | Cette transcription est trop longue pour être gardée d'un seul tenant. Coupez-la en deux. |
| `transcript.err_empty` | There is no text in it. | Il n'y a pas de texte dedans. |
| `transcript.err_unpacked` | This document's text is too large once unpacked. The limit is {limit}. | Le texte de ce document est trop volumineux une fois décompressé. La limite est de {limit}. |
| `transcript.err_docx` | This Word document can't be read. | Ce document Word ne peut pas être lu. |
| `transcript.from_file` | From {name} | Depuis {name} |
| `transcript.pasted` | Pasted | Collée |
| `transcript.added` | Added {when} by you | Ajoutée {when} par vous |
| `transcript.not_processed` | Not processed yet | Pas encore traitée |
| `transcript.process` | Process with {agent} | Traiter avec {agent} |
| `transcript.process_hint` | Decisions, questions and actions are filed in the project. The transcript stays as it is. | Les décisions, les questions et les actions sont classées dans le projet. La transcription ne change pas. |
| `transcript.process_busy` | {Agent} is busy in this page's session. Try again once it has finished. | {Agent} travaille dans la session de cette page. Réessayez quand il aura terminé. |
| `transcript.processed` | Processed {when} by Claude Code | Traitée {when} par Claude Code |
| `transcript.processed_by_you` | Marked processed {when} by you | Marquée traitée {when} par vous |
| `transcript.nothing_filed` | Nothing was filed from it. | Rien n'en a été tiré. |
| `transcript.output_deleted` | Deleted | Élément supprimé |
| `transcript.chip_to_process` | To process | À traiter |
| `transcript.chip_processed` | Processed | Traitée |
| `transcript.mark_not_processed` | Mark as not processed | Marquer comme non traitée |
| `transcript.delete` | Delete transcript | Supprimer la transcription |
| `transcript.deleted` | Transcript deleted | Transcription supprimée |
| `trash.kind_transcript` | Transcript | Transcription |
| `contact.use_participant` | Took part | A participé |
| `contact.in_transcripts` | In transcripts | Dans des transcriptions |
| `transcript.err_read` | This file can't be read. Check that it is still there and try again. | Ce fichier ne peut pas être lu. Vérifiez qu'il est toujours là et réessayez. |
| `transcript.add_person` | Add a person | Ajouter un participant |
| `cmd.transcript_rename` | Rename transcript | Renommer la transcription |
| `cmd.transcript_date` | Set meeting date... | Définir la date de la réunion... |
| `cmd.transcript_person` | Add a person... | Ajouter un participant... |
| `menu.file` | File | Fichier |
| `menu.edit` | Edit | Édition |
| `menu.view` | View | Affichage |
| `menu.view.m` | View (M) | Présentation |
| `menu.go` | Go | Aller |
| `menu.page` | Page | Page |
| `menu.tools` | Tools | Outils |
| `menu.window` | Window (M) | Fenêtre |
| `menu.help` | Help | Aide |
| `menu.button` | Menu | Menu |
| `menu.theme` | Theme | Thème |
| `menu.zoom` | Zoom | Zoom |
| `menu.set_status` | Set status | Définir le statut |
| `cmd.search` | Search... | Rechercher... |
| `cmd.quit` | Quit Acta | Quitter Acta |
| `cmd.about` | About Acta | À propos d'Acta |
| `cmd.select_all` | Select all | Tout sélectionner |
| `cmd.move_to` | Move to... | Déplacer vers... |
| `cmd.go_trash` | Go to trash | Aller à la corbeille |
| `cmd.inbox_open` | Show open notes | Afficher les notes à traiter |
| `cmd.inbox_filed` | Show filed notes | Afficher les notes classées |
| `cmd.unfile` | Unfile | Remettre à traiter |
| `cmd.new_branch` | New branch... | Nouvelle branche... |
| `cmd.clear_browser` | Clear browser data... | Effacer les données du navigateur... |
| `menu.app.settings` | Settings... (M) | Réglages... |
| `menu.app.services` | Services (M) | Services |
| `menu.app.hide` | Hide Acta (M) | Masquer Acta |
| `menu.app.hide_others` | Hide others (M) | Masquer les autres |
| `menu.app.show_all` | Show all (M) | Tout afficher |
| `menu.window.minimize` | Minimize (M) | Placer dans le Dock |
| `menu.window.zoom` | Zoom (M) | Zoom |
| `shortcuts.menu_bar` | Menu bar | Barre de menus |
| `vault.status.locked` | Vault locked | Accès verrouillés |
| `vault.status.unlocked` | Vault unlocked | Accès déverrouillés |
| `vault.status.locks_at` | Locks at {time} if unused | Se verrouillent à {time} sans utilisation |
| `vault.status.locks_quit` | Locks when Acta quits | Se verrouillent quand Acta se ferme |
| `vault.lock` | Lock vault | Verrouiller les accès |
| `cmd.vault_go` | Go to vault | Aller aux accès |
| `cmd.vault_lock` | Lock vault | Verrouiller les accès |
| `cmd.vault_unlock` | Unlock vault | Déverrouiller les accès |
| `cmd.vault_create` | Create the vault... | Activer les accès... |
| `cmd.vault_unlock_recovery` | Unlock with recovery key... | Déverrouiller avec la clé de récupération... |
| `cmd.vault_replace_recovery` | Replace recovery key... | Remplacer la clé de récupération... |
| `cmd.vault_make_recovery` | Make a recovery key... | Créer une clé de récupération... |
| `cmd.vault_change_master` | Change master password... | Modifier le mot de passe principal... |
| `cmd.vault_settings` | Vault settings | Paramètres des accès |
| `vault.create.title` | Create the vault | Activer les accès |
| `vault.create.pin_title` | Set up a Windows Hello PIN first | Configurez d'abord un code PIN Windows Hello |
| `vault.create.pin_body` | The vault unlocks with Windows Hello: a PIN, your face or your fingerprint. Add a PIN in Windows' sign-in options, then come back: this dialog goes on by itself. | Les accès se déverrouillent avec Windows Hello : un code PIN, votre visage ou votre empreinte. Ajoutez un code PIN dans les options de connexion de Windows, puis revenez : cette fenêtre reprend d'elle-même. |
| `vault.create.open_signin` | Open sign-in options | Ouvrir les options de connexion |
| `vault.create.hello_body` | Windows Hello unlocks the vault: your PIN, face or fingerprint, as when you sign in to Windows. Acta also gives you a recovery key, for when Windows Hello is reset or you move to another computer. | Windows Hello déverrouille les accès : votre code PIN, votre visage ou votre empreinte, comme à l'ouverture de session Windows. Acta vous donne aussi une clé de récupération, pour le cas où Windows Hello serait réinitialisé ou si vous changez d'ordinateur. |
| `vault.create.continue` | Continue | Continuer |
| `vault.recovery.title` | Your recovery key | Votre clé de récupération |
| `vault.recovery.title_new` | Your new recovery key | Votre nouvelle clé de récupération |
| `vault.recovery.body` | If Windows Hello is reset or you move to another computer, these 24 words open the vault. Acta shows them only now and does not keep them. Without them and without Windows Hello, the values in the vault are lost for good; titles, usernames and sites stay readable. | Si Windows Hello est réinitialisé ou si vous changez d'ordinateur, ces 24 mots ouvrent les accès. Acta ne les montre qu'ici et ne les garde pas. Sans eux et sans Windows Hello, les valeurs des accès sont perdues pour de bon ; les titres, noms d'utilisateur et sites restent lisibles. |
| `vault.recovery.hint` | Keep it off this computer: anything running as you, Claude Code included, can read files here. | Gardez-la hors de cet ordinateur : tout ce qui s'exécute sous votre compte, Claude Code compris, peut lire les fichiers qui s'y trouvent. |
| `vault.recovery.save` | Save as file... | Enregistrer dans un fichier... |
| `vault.recovery.file_name` | Acta vault recovery key | Clé de récupération des accès Acta |
| `vault.recovery.saved` | Saved as {file} | Enregistrée sous {file} |
| `vault.recovery.save_failed` | Could not save the file. {reason} | Impossible d'enregistrer le fichier. {reason} |
| `vault.recovery.kept` | I have kept it | Je l'ai conservée |
| `vault.recovery.not_kept` | The vault locked before this recovery key was kept, so it opens nothing. Throw away any copy of it. | Les accès se sont verrouillés avant que cette clé de récupération soit enregistrée : elle n’ouvre rien. Jetez toute copie de cette clé. |
| `vault.create.hello_failed` | Windows Hello did not confirm, so the vault was not created. Try again. | Windows Hello n'a pas confirmé : les accès n'ont pas été activés. Réessayez. |
| `vault.recovery.hello_failed` | Windows Hello did not confirm, so nothing was saved. Try again. | Windows Hello n'a pas confirmé : rien n'a été enregistré. Réessayez. |
| `vault.create.failed` | The vault could not be created. Nothing was saved. Try again. | Les accès n'ont pas pu être activés. Rien n'a été enregistré. Réessayez. |
| `vault.create.body` | Choose a master password. It seals every secret you keep here. | Choisissez un mot de passe principal. Il scelle chaque secret gardé ici. |
| `vault.master` | Master password | Mot de passe principal |
| `vault.master_repeat` | Repeat the master password | Répétez le mot de passe principal |
| `vault.master.short` | At least {n} characters | Au moins {n} caractères |
| `vault.master.weak` | Weak: a longer password is safer | Faible : un mot de passe plus long est plus sûr |
| `vault.master.fair` | Fair: a few more words make it strong | Moyen : quelques mots de plus le rendent solide |
| `vault.master.strong` | Strong | Solide |
| `vault.master.mismatch` | The two passwords differ. | Les deux mots de passe diffèrent. |
| `vault.create.write_title` | Write it down | Notez-le |
| `vault.create.write_body` | If you forget your master password, the values in the vault are lost for good. Acta cannot recover them, and nobody else can. Titles, usernames and sites stay readable. | Si vous oubliez votre mot de passe principal, les valeurs des accès sont perdues pour de bon. Acta ne peut pas les récupérer, et personne d'autre non plus. Les titres, noms d'utilisateur et sites restent lisibles. |
| `vault.create.written` | I have written down my master password or stored it somewhere safe | J'ai noté mon mot de passe principal ou je l'ai rangé en lieu sûr |
| `vault.create.back` | Back | Retour |
| `vault.create.confirm` | Create vault | Activer les accès |
| `vault.creating` | Creating the vault... | Activation des accès... |
| `vault.unlock.title` | Unlock the vault | Déverrouiller les accès |
| `vault.unlock.hello_failed` | Windows Hello did not unlock the vault. | Windows Hello n'a pas déverrouillé les accès. |
| `vault.unlock.try_again` | Try again | Réessayer |
| `vault.unlock.use_recovery` | Use the recovery key... | Utiliser la clé de récupération... |
| `vault.recovery.unlock_title` | Unlock with your recovery key | Déverrouiller avec votre clé de récupération |
| `vault.recovery.body_reset` | Windows Hello was reset on this computer, so it no longer opens the vault. Type your recovery key to unlock it; then set up Windows Hello again. | Windows Hello a été réinitialisé sur cet ordinateur et n'ouvre plus les accès. Saisissez votre clé de récupération pour les déverrouiller, puis configurez à nouveau Windows Hello. |
| `vault.recovery.body_not_set` | Windows Hello does not unlock the vault on this computer yet. Type your recovery key to unlock it. | Windows Hello ne déverrouille pas encore les accès sur cet ordinateur. Saisissez votre clé de récupération pour les déverrouiller. |
| `vault.recovery.body_plain` | Type the 24 words of your recovery key. | Saisissez les 24 mots de votre clé de récupération. |
| `vault.recovery.placeholder` | The 24 words, in order | Les 24 mots, dans l'ordre |
| `vault.recovery.count` | {n} of 24 words | {n} mots sur 24 |
| `vault.recovery.unknown_word` | “{word}” is not a word of a recovery key. | « {word} » n'est pas un mot de clé de récupération. |
| `vault.recovery.invalid` | These words are not a recovery key. Check each one against your copy. | Ces mots ne forment pas une clé de récupération. Vérifiez-les un par un avec votre copie. |
| `vault.recovery.wrong` | This is not the recovery key of this vault. | Ce n'est pas la clé de récupération de vos accès. |
| `vault.recovery.open_file` | Open the saved file... | Ouvrir le fichier enregistré... |
| `vault.recovery.file_invalid` | This file holds no recovery key. | Ce fichier ne contient pas de clé de récupération. |
| `vault.unlock.confirm` | Unlock | Déverrouiller |
| `vault.unlocking` | Unlocking... | Déverrouillage... |
| `vault.unlock.wrong` | Wrong master password. | Mot de passe principal incorrect. |
| `vault.unlock.damaged` | The vault's key record is damaged, so the vault cannot be unlocked. Titles, usernames and sites are intact. A snapshot from before the damage can bring it back. | L'enregistrement de la clé des accès est endommagé : les accès ne peuvent pas être déverrouillés. Les titres, noms d'utilisateur et sites sont intacts. Un instantané antérieur aux dégâts peut le rétablir. |
| `vault.hello_setup.title` | Set up Windows Hello again | Configurer à nouveau Windows Hello |
| `vault.hello_setup.title_new` | Set up Windows Hello for the vault | Configurer Windows Hello pour les accès |
| `vault.hello_setup.body` | So that your PIN, face or fingerprint unlocks the vault on this computer. | Pour que votre code PIN, votre visage ou votre empreinte déverrouille les accès sur cet ordinateur. |
| `vault.hello_setup.confirm` | Set up Windows Hello | Configurer Windows Hello |
| `vault.hello_setup.failed` | Windows Hello did not confirm. Try again, or choose Later. | Windows Hello n'a pas confirmé. Réessayez, ou choisissez Plus tard. |
| `vault.hello_setup.pin_needed` | Windows Hello is not set up on this computer. Add a PIN in Windows' sign-in options, then set it up here. | Windows Hello n'est pas configuré sur cet ordinateur. Ajoutez un code PIN dans les options de connexion de Windows, puis configurez-le ici. |
| `vault.setup.later` | Later | Plus tard |
| `vault.changing` | Changing... | Modification... |
| `vault.change_master_ellipsis` | Change master password... | Modifier le mot de passe principal... |
| `vault.change.title` | Change master password | Modifier le mot de passe principal |
| `vault.change.current` | Current master password | Mot de passe principal actuel |
| `vault.change.new` | New master password | Nouveau mot de passe principal |
| `vault.change.repeat` | Repeat the new master password | Répétez le nouveau mot de passe principal |
| `vault.change.backups_note` | Backups made before today still open with your previous master password. | Les sauvegardes faites avant aujourd'hui s'ouvrent toujours avec votre ancien mot de passe principal. |
| `vault.change.confirm` | Change master password | Modifier le mot de passe principal |
| `vault.replace_recovery_ellipsis` | Replace recovery key... | Remplacer la clé de récupération... |
| `vault.make_recovery_ellipsis` | Make a recovery key... | Créer une clé de récupération... |
| `settings.vault` | Vault | Accès |
| `settings.vault.none_hint` | Passwords, keys and certificates, sealed until you unlock the vault. | Mots de passe, clés et certificats, scellés jusqu'à ce que vous déverrouilliez les accès. |
| `settings.vault.lock_after` | Lock after | Verrouiller après |
| `settings.vault.lock.5m` | 5 minutes | 5 minutes |
| `settings.vault.lock.15m` | 15 minutes | 15 minutes |
| `settings.vault.lock.30m` | 30 minutes | 30 minutes |
| `settings.vault.lock.1h` | 1 hour | 1 heure |
| `settings.vault.lock.2h` | 2 hours | 2 heures |
| `settings.vault.lock.4h` | 4 hours | 4 heures |
| `settings.vault.lock.8h` | 8 hours | 8 heures |
| `settings.vault.lock.quit` | When Acta quits | À la fermeture d'Acta |
| `settings.vault.lock_hint` | Without use. It also locks when you lock your computer or it sleeps. | Sans utilisation. Ils se verrouillent aussi quand vous verrouillez votre ordinateur ou qu'il se met en veille. |
| `settings.vault.master` | Master password | Mot de passe principal |
| `settings.vault.master_changed` | Changed {when} | Modifié {when} |
| `settings.vault.hello` | Windows Hello | Windows Hello |
| `settings.vault.hello_on` | Your PIN, face or fingerprint unlocks the vault. | Votre code PIN, votre visage ou votre empreinte déverrouille les accès. |
| `settings.vault.hello_off` | Not set up: the vault asks for your recovery key. | Non configuré : les accès demandent votre clé de récupération. |
| `settings.vault.recovery` | Recovery key | Clé de récupération |
| `settings.vault.recovery_none` | No recovery key yet | Pas encore de clé de récupération |
| `settings.vault.recovery_hint` | Made {date}. Opens the vault if Windows Hello is reset or on another computer. | Créée le {date}. Ouvre les accès si Windows Hello est réinitialisé, ou sur un autre ordinateur. |
| `vault.master_setup.title` | Choose a master password | Choisissez un mot de passe principal |
| `vault.master_setup.body` | It unlocks the vault on this computer. Your recovery key still opens it too. | Il déverrouille les accès sur cet ordinateur. Votre clé de récupération les ouvre toujours aussi. |
| `vault.master_setup.confirm` | Set master password | Définir le mot de passe principal |
| `vault.foreign.title` | Entries from a backup | Accès d'une sauvegarde |
| `vault.foreign.step` | Entries from a backup ({i} of {n}) | Accès d'une sauvegarde ({i} sur {n}) |
| `vault.foreign.body` | {n} entry from a backup needs that backup's passphrase. · {n} entries from a backup need that backup's passphrase. | {n} accès d'une sauvegarde demande la phrase secrète de cette sauvegarde. · {n} accès d'une sauvegarde demandent la phrase secrète de cette sauvegarde. |
| `vault.foreign.body_recovery` | {n} entry from a backup needs that vault's recovery key. · {n} entries from a backup need that vault's recovery key. | {n} accès d'une sauvegarde demande la clé de récupération de cet autre Acta. · {n} accès d'une sauvegarde demandent la clé de récupération de cet autre Acta. |
| `vault.foreign.body_master` | {n} entry from a backup needs that vault's master password. · {n} entries from a backup need that vault's master password. | {n} accès d'une sauvegarde demande le mot de passe principal de cet autre Acta. · {n} accès d'une sauvegarde demandent le mot de passe principal de cet autre Acta. |
| `vault.foreign.imported` | Imported {date} | Importés le {date} |
| `vault.foreign.placeholder` | That backup's passphrase | Phrase secrète de cette sauvegarde |
| `vault.foreign.placeholder_master` | That vault's master password | Mot de passe principal de cet autre Acta |
| `vault.foreign.use_recovery` | Use that vault's recovery key instead | Utiliser plutôt la clé de récupération de cet autre Acta |
| `vault.foreign.use_master` | Use that vault's master password instead | Utiliser plutôt le mot de passe principal de cet autre Acta |
| `vault.foreign.skip` | Skip | Plus tard |
| `vault.foreign.delete` | Delete them... | Les supprimer... |
| `vault.foreign.wrong` | Wrong passphrase for this backup. | Phrase secrète incorrecte pour cette sauvegarde. |
| `vault.foreign.wrong_recovery` | This is not the recovery key of that backup's vault. | Ce n'est pas la clé de récupération des accès de cette sauvegarde. |
| `vault.foreign.wrong_master` | Wrong master password for that vault. | Mot de passe principal incorrect pour cet autre Acta. |
| `vault.foreign.damaged` | {n} entry still holds a value that could not be decrypted. It may be damaged. · {n} entries still hold values that could not be decrypted. They may be damaged. | {n} accès contient encore une valeur qui n'a pas pu être déchiffrée. Elle est peut-être endommagée. · {n} accès contiennent encore des valeurs qui n'ont pas pu être déchiffrées. Elles sont peut-être endommagées. |
| `vault.foreign.delete_title` | Delete {n} entry from a backup? · Delete {n} entries from a backup? | Supprimer {n} accès d'une sauvegarde ? · Supprimer {n} accès d'une sauvegarde ? |
| `vault.foreign.delete_body` | Their secrets cannot be opened without that backup's passphrase, recovery key or master password. Titles, usernames and sites go too. The backup file still holds them. | Leurs secrets ne peuvent pas s'ouvrir sans la phrase secrète, la clé de récupération ou le mot de passe principal de cette sauvegarde. Les titres, noms d'utilisateur et sites partent aussi. Le fichier de sauvegarde les contient toujours. |
| `vault.foreign.delete_confirm` | Delete entries | Supprimer les accès |
| `vault.replace.title` | Replace the recovery key | Remplacer la clé de récupération |
| `vault.replace.body` | Acta makes a new recovery key, and the current one stops opening the vault. Backups made before today still open with the current one, and with their own passphrase. | Acta crée une nouvelle clé de récupération, et l'actuelle cesse d'ouvrir les accès. Les sauvegardes faites avant aujourd'hui s'ouvrent toujours avec l'actuelle, et avec leur propre phrase secrète. |
| `vault.copied_toast` | Copied. The clipboard clears in 30 s. | Copié. Le presse-papiers sera vidé dans 30 s. |
| `vault.copy_failed` | Could not copy: another program is holding the clipboard. Try again. | Copie impossible : un autre programme occupe le presse-papiers. Réessayez. |
| `vault.clear_failed` | Could not clear the clipboard. Copy something else to replace the password. | Impossible de vider le presse-papiers. Copiez autre chose pour remplacer le mot de passe. |
| `cmd.vault_new` | New vault entry | Nouvel accès |
| `cmd.vault_rename` | Rename vault entry | Renommer l'accès |
| `cmd.vault_delete` | Delete vault entry | Supprimer l'accès |
| `cmd.vault_env_paste` | Paste .env | Coller un .env |
| `trash.kind_vault` | Vault entry | Accès |
| `vault.title` | Vault | Accès |
| `vault.scope_project` | {level} · {entries} (`vault.count`) | {level} · {entries} |
| `vault.scope_all` | All projects · {entries} (`vault.count`) | Tous les projets · {entries} |
| `vault.count` | {n} entry · {n} entries | {n} accès · {n} accès |
| `vault.scope_locked` | Locked | Verrouillés |
| `vault.help_stage1` | Passwords, keys and certificates, sealed until you unlock the vault. | Mots de passe, clés et certificats, scellés jusqu'à ce que vous déverrouilliez les accès. |
| `vault.help_details_stage1` | While the vault is unlocked, a program running as you could read Acta's memory: lock the vault when you step away. | Tant que les accès sont déverrouillés, un programme lancé sous votre compte pourrait lire la mémoire d'Acta : verrouillez les accès quand vous vous absentez. |
| `vault.search` | Search the vault | Rechercher dans les accès |
| `vault.unlock_ellipsis` | Unlock... | Déverrouiller... |
| `vault.new` | New entry | Nouvel accès |
| `vault.open` | Open | Ouvrir |
| `vault.col.title` | Title | Titre |
| `vault.col.username` | Username | Nom d'utilisateur |
| `vault.col.hosts` | Hosts | Hôtes |
| `vault.col.used` | Last used | Dernière utilisation |
| `vault.sites_more` | +{n} | +{n} |
| `vault.copy_main.login` | Copy password | Copier le mot de passe |
| `vault.copy_main.secret` | Copy secret | Copier le secret |
| `vault.copy_main.note` | Copy note | Copier la note |
| `vault.copy_username` | Copy username | Copier le nom d'utilisateur |
| `vault.delete` | Delete entry | Supprimer l'accès |
| `vault.deleted` | Vault entry deleted. | Accès supprimé. |
| `vault.none.title` | No vault yet | Accès pas encore activés |
| `vault.none.body_stage1` | Keep passwords, keys and certificates here, sealed until you unlock the vault. | Gardez ici vos mots de passe, clés et certificats, scellés jusqu'à ce que vous déverrouilliez les accès. |
| `vault.create_ellipsis` | Create the vault... | Activer les accès... |
| `vault.empty.title` | The vault is empty | Aucun accès pour l'instant |
| `vault.empty.body` | Add logins, API keys, servers, databases, .env variables, certificates and notes. | Ajoutez des comptes, des clés d'API, des serveurs, des bases de données, des variables .env, des certificats et des notes. |
| `vault.empty.body_project` | Keep this project's logins, keys, servers and certificates here. Claude Code, working on it, sees only these and those of All projects. | Gardez ici les comptes, clés, serveurs et certificats de ce projet. Claude Code, quand il y travaille, ne voit que ceux-ci et ceux de Tous les projets. |
| `vault.no_match` | No entry matches “{query}”. | Aucun accès ne correspond à « {query} ». |
| `vault.kind.login` | Login | Compte |
| `vault.kind.api_key` | API key | Clé d'API |
| `vault.kind.server` | Server | Serveur |
| `vault.kind.database` | Database | Base de données |
| `vault.kind.env` | Environment variables | Variables d'environnement |
| `vault.kind.file` | Certificate or file | Certificat ou fichier |
| `vault.kind.note` | Secret note | Note secrète |
| `vault.title_placeholder` | Title, such as GitHub | Titre, par exemple GitHub |
| `vault.title_placeholder.api_key` | Title, such as Stripe live key | Titre, par exemple Clé Stripe de production |
| `vault.title_placeholder.server` | Title, such as Client web server | Titre, par exemple Serveur web du client |
| `vault.title_placeholder.database` | Title, such as Orders database | Titre, par exemple Base des commandes |
| `vault.title_placeholder.env` | Title, such as Shop .env | Titre, par exemple .env de la boutique |
| `vault.title_placeholder.file` | Title, such as Client VPN | Titre, par exemple VPN du client |
| `vault.title_placeholder.note` | Title, such as Office Wi-Fi | Titre, par exemple Wi-Fi du bureau |
| `vault.title_required` | An entry needs a title. | Un accès doit avoir un titre. |
| `vault.prop.kind` | Kind | Catégorie |
| `vault.prop.username` | Username | Nom d'utilisateur |
| `vault.prop.sites` | Sites | Sites |
| `vault.prop.hosts` | Hosts | Hôtes |
| `vault.prop.key_id` | Key or client id | ID de clé ou de client |
| `vault.prop.tenant` | Tenant or region | Locataire ou région |
| `vault.prop.protocol` | Protocol | Protocole |
| `vault.prop.host` | Host | Hôte |
| `vault.prop.port` | Port | Port |
| `vault.prop.engine` | Engine | Moteur |
| `vault.prop.database` | Database | Base de données |
| `vault.prop.level` | Level | Niveau |
| `vault.prop.public_key` | SSH public key | Clé publique SSH |
| `vault.add.username` | Username | Nom d'utilisateur |
| `vault.add.sites` | Sites | Sites |
| `vault.add.field` | Field | Champ |
| `vault.add.hosts` | Hosts | Hôtes |
| `vault.add.key_id` | Key or client id | ID de clé ou de client |
| `vault.add.tenant` | Tenant or region | Locataire ou région |
| `vault.add.public_key` | SSH public key | Clé publique SSH |
| `vault.protocol.other` | Other | Autre |
| `vault.host_placeholder` | db.example.com | db.example.com |
| `vault.host_invalid` | Type a host name or an IP address, such as db.example.com. | Saisissez un nom d'hôte ou une adresse IP, comme db.example.com. |
| `vault.port_invalid` | A port is a number from 1 to 65535. | Un port est un nombre de 1 à 65535. |
| `vault.add_site` | Add site | Ajouter un site |
| `vault.remove_site` | Remove site | Retirer le site |
| `vault.site_placeholder` | github.com or https://github.com | github.com ou https://github.com |
| `vault.site_invalid` | Type a host like github.com or an address like https://github.com. | Saisissez un hôte comme github.com ou une adresse comme https://github.com. |
| `vault.meta` | {id} · Added {date} | {id} · Ajouté le {date} |
| `vault.section.secrets` | Secrets | Secrets |
| `vault.field.password` | Password | Mot de passe |
| `vault.field.totp` | One-time code | Code à usage unique |
| `vault.field.secret` | Secret | Secret |
| `vault.field.private_key` | Private key | Clé privée |
| `vault.field.passphrase` | Passphrase | Phrase secrète de la clé |
| `vault.field.file` | File | Fichier |
| `vault.field.note` | Note | Note |
| `vault.not_set` | Not set | Non défini |
| `vault.set_ellipsis` | Set... | Définir... |
| `vault.note_lines` | {n} line · {n} lines | {n} ligne · {n} lignes |
| `vault.locked` | Locked | Verrouillé |
| `vault.locked_meanwhile` | The vault locked before this was saved. Unlock it and try again. | Les accès se sont verrouillés avant l’enregistrement. Déverrouillez-les et réessayez. |
| `vault.locked_foreign` | Locked: from a backup | Verrouillé : d'une sauvegarde |
| `vault.value_damaged` | Could not be decrypted | Déchiffrement impossible |
| `vault.reveal` | Reveal | Afficher |
| `vault.hide` | Hide | Masquer |
| `vault.seconds_left` | {n} s | {n} s |
| `vault.copy` | Copy | Copier |
| `vault.clears_in` | Clears in {n} s | Effacement dans {n} s |
| `vault.change_ellipsis` | Change... | Modifier... |
| `vault.generate_ellipsis` | Generate... | Générer... |
| `vault.clear_value` | Clear value | Effacer la valeur |
| `vault.rename_field` | Rename field... | Renommer le champ... |
| `vault.make_readable` | Make readable... | Rendre lisible... |
| `vault.make_secret` | Make secret | Rendre secret |
| `vault.delete_field` | Delete field | Supprimer le champ |
| `vault.add_secret_field` | Add a secret field | Ajouter un champ secret |
| `vault.add_custom_field` | Custom field... | Champ personnalisé... |
| `vault.field_ref_tip` | Name for Claude Code: {ref} | Nom pour Claude Code : {ref} |
| `vault.field_name_taken` | This entry already has a field named {ref}. | Cet accès a déjà un champ nommé {ref}. |
| `vault.field_name_builtin` | {ref} is a name Acta keeps for its own fields. Choose another. | {ref} est un nom qu'Acta réserve à ses propres champs. Choisissez-en un autre. |
| `vault.env.add` | Add variable | Ajouter une variable |
| `vault.rename_variable` | Rename variable... | Renommer la variable... |
| `vault.delete_variable` | Delete variable | Supprimer la variable |
| `vault.gen.chars` | Characters | Caractères |
| `vault.gen.words` | Words | Mots |
| `vault.gen.length` | Length | Longueur |
| `vault.gen.symbols` | Symbols | Symboles |
| `vault.gen.separator` | Separator | Séparateur |
| `vault.gen.space` | Space | Espace |
| `vault.gen.strength` | {strength} · about {bits} bits | {strength} · environ {bits} bits |
| `vault.gen.weak` | Weak | Faible |
| `vault.gen.fair` | Fair | Moyen |
| `vault.gen.strong` | Strong | Solide |
| `vault.gen.another` | Another | Autre |
| `vault.gen.use` | Use | Utiliser |
| `vault.field_name` | Name | Nom |
| `vault.field_name_placeholder` | Security answer | Réponse de sécurité |
| `vault.field_value` | Value | Valeur |
| `vault.field_secret` | Secret | Secret |
| `vault.field_add` | Add field | Ajouter le champ |
| `vault.field_add_unlock` | Unlock and add | Déverrouiller et ajouter |
| `vault.field_limit` | 20 fields at most. | 20 champs au maximum. |
| `vault.unseal.title` | Make “{field}” readable? | Rendre « {field} » lisible ? |
| `vault.unseal.body` | It will be stored like a title: Claude Code and any program running as you could read it. | Il sera enregistré comme un titre : Claude Code et tout programme lancé sous votre compte pourraient le lire. |
| `vault.unseal.confirm` | Make readable | Rendre lisible |
| `vault.section.variables` | Variables | Variables |
| `vault.env.empty` | Paste the text of a .env file, or import the file. | Collez le texte d'un fichier .env, ou importez le fichier. |
| `vault.env.paste` | Paste .env | Coller un .env |
| `vault.env.preview_title` | {n} variable read · {n} variables read | {n} variable lue · {n} variables lues |
| `vault.env.length` | {n} character · {n} characters | {n} caractère · {n} caractères |
| `vault.env.empty_value` | empty | vide |
| `vault.env.replaces` | replaces the current value | remplace la valeur actuelle |
| `vault.env.skipped` | {n} line is not a variable and is skipped: line {lines}. · {n} lines are not variables and are skipped: lines {lines}. | {n} ligne n'est pas une variable et est ignorée : ligne {lines}. · {n} lignes ne sont pas des variables et sont ignorées : lignes {lines}. |
| `vault.env.reserved` | {n} name is kept for the entry's own fields and is skipped: {names}. · {n} names are kept for the entry's own fields and are skipped: {names}. | {n} nom est réservé aux champs de l'accès et est ignoré : {names}. · {n} noms sont réservés aux champs de l'accès et sont ignorés : {names}. |
| `vault.env.confirm` | Add variables | Ajouter les variables |
| `vault.env.none` | No variables found: lines look like NAME=value. | Aucune variable trouvée : les lignes ont la forme NOM=valeur. |
| `vault.env.limit` | 200 variables at most. | 200 variables au maximum. |
| `vault.unlock_recovery_ellipsis` | Unlock with recovery key... | Déverrouiller avec la clé de récupération... |
| `vault.file.none` | No file | Aucun fichier |
| `vault.show_typing` | Show while typing | Afficher pendant la saisie |
| `vault.totp_placeholder` | otpauth:// link or setup key | Lien otpauth:// ou clé de configuration |
| `vault.totp_invalid` | Paste the otpauth:// link or the setup key the site shows. | Collez le lien otpauth:// ou la clé de configuration que le site affiche. |
| `vault.totp_left` | {n} s | {n} s |
Strings that exist in the behaviour sections but are not in this table are a defect of the table: add the row in the same change that adds the string.

### 10.4.1 Keys of the workbench layout (4.8)

Moved into 10.4 when 4.8 was implemented (M8), with the texts that replaced "Toggle sidebar", "Zoom tool window" and "Tabs and tool windows"; the commands that moved a tool window to a dock and widened or narrowed a pane left with them. `{view}` is always a view's name key (`view.projects`, `tree.inbox`, `tree.knowledge`, `terminal.title`, `chat.title`), never translated twice or inflected: the colon form keeps every sentence whole in French, where a view's gender would otherwise change the participle. `view.agent_browser` ("Agent browser", "Navigateur de l'agent") joined 10.4 with ADR 0010, with the `browser.*` keys of the Agent browser view (components-app.md 5).

### 10.4.2 Keys of the tree (4.2.1)

Moved into 10.4 when 4.2.1 was implemented: `tree.unread`, `tree.empty` and `tree.collapse_all` right after `tree.move_epic`, `cmd.tree_collapse_all` after `cmd.new_project`. The ghost row reuses `topic.new` and the empty tree's button `cmd.new_project`. The Knowledge row's count is gone from the tree, so no key changes for it.

### 10.4.3 Keys of folder sets and commit modes (ADR 0011)

Moved into 10.4 when the folders UI of ADR 0011 was implemented: removed `folders.primary`, `folders.include`, `folders.not_used`, `folders.set_here`, `folders.uses`, `folders.make_primary`, `cmd.folder_primary`, `cmd.folders_include`, `cmd.folders_exclude` and `terminal.missing.body` (replaced by its three level keys); `folders.hint` changed; the new `folders.*` keys after `folders.picker`, `terminal.missing.body.*`, `terminal.missing.other`, `terminal.running_in` and `terminal.restart_in` after `terminal.restart.confirm`, `cmd.folder_*` and `cmd.commit_mode*` after `cmd.folders_bulk`, `settings.auto_commit*` after `settings.not_found`, `import.auto_commit` after `import.wrong_passphrase` (retired after the security audit of 2026-11-22: an import never brings commit modes, ADR 0011 amended; removed from the table and the code). The checkbox of `settings.auto_commit` reuses `folders.commit.as_user`. `{branch}` is the branch's name as git has it, never translated; `{key}` is a settings key (`attribution`, `env`), never translated. The `folders.git.*` keys of the pull and branch actions (ADR 0011 addendum, components-folders.md 5, Pull and branch) and `cmd.folder_pull`, `cmd.folder_fetch`, `cmd.folder_branch` were added with them. *Pull* and *Fetch* stay in English in French, as git's own verbs; `{message}` is git's last line, untranslated.

### 10.4.4 Keys of due dates (10.2.1)

Moved into 10.4 when due dates were implemented: `prop.due` after `prop.level`, the `due.*` keys right after it, `event.due_*` after `event.status`, `table.due` and `table.filter.overdue`, `table.filter.week` after `table.reset`, `cmd.due_*` after `cmd.set_status`. Month and weekday names and the compact form are formats of 10.2.1, not keys. In French, *échéance* is feminine ("Aucune"), and `{date}` takes "le" or "au" from the string (10.2). `due.in_days` and `due.tip.in_days` are used from 2 days ahead (today and tomorrow have their own keys), so their singular forms only serve the plural rule. `due.tip.date` is the tooltip of a date on a closed record, which is never "overdue". The picker's Clear button reuses `common.clear`. Agent-facing text (`due 11-27 (6d)`, `overdue 3d`) is protocol, English only, and not in this catalogue (10).

### 10.4.5 Keys of the Overview (components-records.md 5)

Moved into 10.4 when the Overview was implemented: `overview.*` after `section.knowledge`, `filter.*` after `table.filter.week`, `cmd.show_*` and `cmd.overview_*` after `cmd.go_inbox`. Reused, not duplicated: "No epic" is `tree.no_epic`, the Knowledge block label is `section.knowledge`. Every `{n}` and `{days}` takes `tnum`; `{days}` is always 7 or more, so its sentences are written in the plural; `{when}` is the long form of 10.2 and the French brings its own preposition ("Dernière activité mardi à 14:05", "Dernière activité le 12 nov. 2026"). Memories are feminine in French (*mémoire*), topics masculine (*sujet*), epics masculine (*epic*). `overview.inbox` is chosen by `{n}`; with one note, "the oldest" would be wrong, so the singular form names that note's age directly. `filter.decided_week` lists topics, so "Décidés" agrees with *sujets*. Agent-facing text (`Attention: blocked T-12 ...`, `· no activity 12d`) is protocol, English only, and not in this catalogue (10).

### 10.4.6 Keys of questions and people

Amended 2026-11-22: people are contacts (components-contacts.md 5); the `person.*` keys that 10.4.11 lists as replaced are not moved into 10.4.

New with questions and Report to (2026-11-21; components-questions.md 5, data.md 11 requests 18 and 19). Moved into 10.4 when questions and Report to were implemented (branch `gpui-engineer/questions-ui`): `section.questions` after `section.description`, `prop.report_to` after `prop.due`, `event.report_*` after `event.due_*`, `table.questions*` and `table.report_to` after `table.due`, the `cmd.*` keys after `cmd.due_*` (`cmd.show_questions_late` after `cmd.show_stale_memories`, `overview.questions_late` after `overview.memories`), the other families together after `kb.*`. In French, *question* is feminine ("répondue", "abandonnée", "close"); the person is user text and always follows a colon in French ("Posée à : Marie", "À rapporter à : le service RH"), so no article or preposition ever meets it (10.3). `{name}` is a person or a record name, never translated; `{date}` is the absolute date of 10.2.

`questions.more_*_overdue` replace `questions.more_*` when `{late}` is above 0, and `table.questions_tip_overdue` replaces `table.questions_tip` the same way (its first form is for one question, which is then the overdue one). The overdue clause ("1 overdue", "dont 1 en retard") is drawn in `warning` as one run (components-questions.md 5): the implementation marks the span of that clause in the formatted string, it never builds the sentence from fragments. `report.pending`, `report.done` and the events agree with *sujet* and *epic*, both masculine. The relative phrases of an answer date reuse `due.*` (10.4.4); the empty Answer by value reuses `due.none` (« Aucune », agreeing with *date*), Clear in the popover `common.clear`, and the remaining menu items `common.edit` and `common.delete`. Agent-facing text (`Q-12 Marie · overdue 3d`, `report to Marie`) is protocol, English only, and not in this catalogue (10).

### 10.4.7 Keys of attachments

New with attachments (2026-11-21; components-attachments.md 5, ADR 0012, data.md 11 request 20). Moved into 10.4 and `catalogue.rs` when attachments were implemented (branch `gpui-engineer/attachments-ui`): the `attach.*` family after the `inbox.*` keys, `settings.attachments` after `settings.database`, `export.include_files` and `export.too_large` (the ADR 0012 amendment's copy) after `export.warning`, `import.files_missing` after `import.network_folders`, `cmd.attach` and `cmd.attachment_save` after `cmd.save_file`. Added with the implementation, for review: `attach.saved` and `attach.show_in_folder` (the Save as toast and its action, components-attachments.md 5; the French of `attach.saved` was not in the spec), and `attach.gone` (the error toast when a file an editor stored ahead of its row was purged before the record was saved, from the review of 2026-11-22). In French the word is *fichier* (masculine): "Fichier retiré". `{size}` is the size format of components-attachments.md 5 ("2.1 MB" / "2,1 Mo"); `{name}` a file name, never translated; `{folder}` the folder's path as the system gives it.

`{date}` and `{time}` in `attach.pasted_name` are `2026-11-21` and `14.05` in both languages: a file name is not localised (10.2). The units B / KB / MB and o / Ko / Mo are formats, not keys; "25 Mo" and "10 Mo" inside the French sentences take U+202F before the unit (10.1). `attach.moved_to` is plural in French because it heads a list of files. "Open in another app" came back with the amendment of 2026-11-25 to ADR 0012 (edit and save back, like FileZilla): `attach.open` to `attach.recover_kept`, and `cmd.attachment_open` after `cmd.attachment_save`, were added with its implementation (branch `gpui-engineer/attach-open-with`), for review; `attach.editing` is plural on `{n}`, `{file}` and `{name}` are file names, `{note}` the first line of the note (or the title of the topic or epic) the file is on, `{reason}` the error as the system says it. Agent-facing text (`· files: A-4 plan.pdf 2.1M`) is protocol, English only, and not in this catalogue (10).

### 10.4.8 Keys of Ready for Claude Code (ADR 0013)

New with ADR 0013 (2026-11-22; components-app.md 5, screens.md 8.26). Moved into 10.4 and `catalogue.rs` when the checklist was implemented, as a `ready.*` family before the `settings.*` keys, with the two `status.*` keys beside the status bar's; `settings.check.cli` is removed (its row is now `ready.claude`). Added with the implementation, for review: `quit.installing` (the quit confirmation while an install runs) and `terminal.ended_once` (the last line of a one-off terminal session, which has no restart). `{name}` is a tool's name, never translated ("Git", "GitHub CLI", "Claude Code"); `{version}` and `{minimum}` are version numbers as the tool prints them; `{elapsed}` is `m:ss`; `{code}` the exit code in decimal. Package ids and commands are protocol, not copy, and are never translated.

`{manager}` in `ready.uninstall` is the manager's name as a proper noun ("winget", "Homebrew", "apt"), or `ready.uninstall.native` for Claude Code's native install. `ready.agreements` is shown only for winget commands, which pass `--accept-package-agreements` and `--accept-source-agreements` (winget has no stdin to ask on). Retry on a failed row is `common.retry`; everywhere else re-checking is `ready.check_again`.

### 10.4.9 Keys of dictation (ADR 0014)

New with dictation (2026-11-22; components-voice.md 5, screens.md 8.27). Moved into 10.4 and `catalogue.rs` when dictation was implemented (branch `gpui-engineer/voice-ui`): the `voice.*` family after the `attach.*` keys, `cmd.dictate`, `cmd.dictate_stop` and `cmd.voice_settings` after `cmd.folder_branch`. Added with the implementation, for review: `voice.setup.unsupported_cpu`, the first-use dialog's line on an x86-64 processor without AVX2 and FMA (ADR 0014, amendment: `hardware::Reason::UnsupportedCpu`), shown with Close only, as `voice.setup.unavailable`. In French the verb is *dicter* and the noun *dictée* (feminine: "Dictée désactivée"). "Whisper" and the model names (Tiny, Base, Small, Large turbo) are names, kept as written in both languages. `{size}`, `{done}`, `{free}` and `{memory}` use the size format of components-attachments.md 5 (1 KB = 1,024 bytes, as the file managers show sizes: Small is "181 MB", Large turbo "547 MB"; the decimal "190 MB" and "574 MB" of the earlier text are the Hugging Face page's figures); `{percent}` is a whole number with `%` (French: a narrow no-break space before `%`, 10.2); `{shortcut}` is the key as the kbd hint names it on the platform; `{model}` a model name; `{path}` a folder in `type.code`.

The macOS `Info.plist` usage strings (ADR 0014, 8) live with the bundle (`InfoPlist.strings`), not in this catalogue: `NSMicrophoneUsageDescription` "Acta turns what you say into text, on this Mac." / "Acta transforme ce que vous dites en texte, sur ce Mac."; `NSSpeechRecognitionUsageDescription` "Lets the macOS recogniser turn what you say into text, on this Mac." / "Permet à la reconnaissance de macOS de transformer ce que vous dites en texte, sur ce Mac." The delete dialog's buttons and "Show in Explorer" (Finder, file manager) reuse their existing keys.

### 10.4.10 Clarity pass and the timeline without a composer

From the clarity review of 2026-11-22 ([reviews/2026-11-22-clarity.md](reviews/2026-11-22-clarity.md)) and the user's decision of the same day that only Claude Code adds timeline entries (components-records.md 5). **Applied to 10.4 and `catalogue.rs`** (branch `gpui-engineer/polish-2`), with these differences from the lists below, all from the user's ruling of copy.md 7 (one plain line or none, never mechanics) and the QA of the same day: `composer.hint` stays (every multi-line editor's footer uses it); `settings.reading_width.hint`, `settings.resume.hint`, `settings.usage.hint` and `browser.idle.memory` are removed rather than shortened (each restated its label or explained mechanics); `settings.setup.hint` reads "Lets Claude Code read and update your projects in Acta." and is the Set up row's label, not a description under a label repeated on the button; `settings.flash_waiting.hint` keeps its first sentence; `topic.empty_project` drops "No topics yet.", which its heading already says; `prop.id` and `prop.updated` are removed (the meta line replaced both rows, on documents too); `meta.updated` ("Updated {when} by {author}", the meta line of a project, which shows no id), `meta.copy_id` ("Copy id", the id's tooltip) and `palette.epics` ("Epics", the palette's group of epics) are new; `prop.add_report_to` stayed pending with Report to and moved into 10.4 with 10.4.6. The French colon takes U+00A0 (copy.md 10.1). The rule of the pass: one idea per line; what a person needs once (how a setting works, what setup writes, memory use) goes in a tooltip or behind "Details", never on screen at rest.

**Removed** from 10.4: `composer.placeholder`, `composer.hint`, `composer.add`, `cmd.add_entry` (no hand-written entries); `settings.theme.hint` (the segment "System" says it); `usage.no_data` (the status bar shows nothing until there is a number; `usage.no_data.tip` becomes the tooltip of the Settings row "Show plan usage in the status bar" while no report has arrived); `kb.empty.epic` and `kb.empty.project` (one text for every level, `kb.empty`).

**Changed** text in 10.4:

| Key | English | French |
|---|---|---|
| `timeline.empty` | No entries yet. Claude Code logs progress here as it works. | Aucune entrée pour l'instant. Claude Code consigne ici l'avancement au fil du travail. |
| `topic.empty_project` | Capture a note, or create a topic. | Saisissez une note ou créez un sujet. |
| `inbox.empty` | Inbox is empty. Captured notes wait here until they are filed. | La boîte de réception est vide. Les notes saisies attendent ici d'être classées. |
| `inbox.filed_empty` | No filed notes yet. | Aucune note classée pour l'instant. |
| `kb.empty` | No documents or memories yet. | Aucun document ni mémoire pour l'instant. |
| `overview.idle` | {n} active topic idle for 7 days or more · {n} active topics idle for 7 days or more | {n} sujet en cours inactif depuis 7 jours ou plus · {n} sujets en cours inactifs depuis 7 jours ou plus |
| `overview.inbox` | {n} note in the inbox for {days} days · {n} notes in the inbox, oldest {days} days | {n} note dans la boîte de réception depuis {days} jours · {n} notes dans la boîte de réception, la plus ancienne depuis {days} jours |
| `overview.week.none` | Nothing done, decided or opened this week. Last activity {when}. | Rien de terminé, décidé ni ouvert cette semaine. Dernière activité {when}. |
| `update.ready` | Restart to update | Redémarrer pour mettre à jour |
| `settings.text_size.hint` | Timelines, notes and documents. | Journaux, notes et documents. |
| `settings.language.hint` | What you and Claude Code write is never translated. | Ce que vous et Claude Code écrivez n'est jamais traduit. |
| `settings.layout.desc` | Puts every view back in its default place. | Remet chaque vue à sa place par défaut. |
| `settings.setup.hint` | Installs Acta's plugin, permissions and status line in Claude Code. | Installe le plugin, les autorisations et la ligne d'état d'Acta dans Claude Code. |
| `settings.resume.hint` | Resumes the conversation last held on that page. /clear starts a new one. | Reprend la dernière conversation menée sur cette page. /clear en commence une nouvelle. |
| `settings.flash_waiting.hint` | Only while Acta is in the background. It never takes the focus. | Seulement quand Acta est en arrière-plan. Il ne prend jamais le focus. |
| `settings.usage.hint` | Your plan's 5-hour and 7-day limits, as Claude Code last reported them. | Les limites sur 5 heures et sur 7 jours de votre forfait, selon le dernier relevé de Claude Code. |
| `settings.plugin.hint` | Sessions started in Acta's terminal always load Acta's plugin. To stop that, set "acta@inline": false under enabledPlugins. | Les sessions lancées dans le terminal d'Acta chargent toujours le plugin d'Acta. Pour l'éviter, mettez "acta@inline": false sous enabledPlugins. |
| `settings.snapshots.today` | {n} snapshot, from today, {time} · {n} snapshots, newest today, {time} | {n} instantané, d'aujourd'hui à {time} · {n} instantanés, le plus récent d'aujourd'hui à {time} |
| `settings.snapshots.older` | {n} snapshot, from {datetime} · {n} snapshots, newest {datetime} | {n} instantané, du {datetime} · {n} instantanés, le plus récent du {datetime} |
| `settings.setup.body` | Acta adds its plugin, two permissions and its status line to ~/.claude/settings.json. Your own status line still shows first. | Acta ajoute son plugin, deux autorisations et sa ligne d'état à ~/.claude/settings.json. Votre propre ligne d'état reste affichée en premier. |
| `settings.remove.body` | Removes Acta's plugin, permissions and status line from Claude Code, and turns its own memory back on. Your projects stay in Acta. | Retire de Claude Code le plugin, les autorisations et la ligne d'état d'Acta, et réactive sa propre mémoire. Vos projets restent dans Acta. |
| `chat.start.title` | Chat with Claude | Discuter avec Claude |
| `chat.start.body` | claude.ai in a panel, signed in with your own account. Acta never reads the page. | claude.ai dans un panneau, avec votre propre compte. Acta ne lit jamais la page. |
| `chat.start.memory` | Uses about 400 MB of memory once opened. | Utilise environ 400 Mo de mémoire une fois ouvert. |
| `chat.signin` | Sign in by email: open the link, then type the code it shows here. Google or Apple sign-in may be refused. | Connectez-vous par e-mail : ouvrez le lien, puis saisissez ici le code affiché. La connexion Google ou Apple peut être refusée. |
| `chat.signout.body` | Signs you out of claude.ai here. Your conversations stay in your Claude account. | Vous déconnecte de claude.ai ici. Vos conversations restent dans votre compte Claude. |
| `chat.runtime.body` | WebView2 is not installed, so claude.ai cannot show here. Everything else works. | WebView2 n'est pas installé : claude.ai ne peut pas s'afficher ici. Tout le reste fonctionne. |
| `browser.address` | Address | Adresse |
| `browser.idle.body` | Claude Code opens pages here: your dev server, or sites you signed into here. It never opens claude.ai and never types passwords. | Claude Code ouvre ses pages ici : votre serveur de développement, ou les sites auxquels vous vous êtes connecté ici. Il n'ouvre jamais claude.ai et ne saisit jamais de mot de passe. |
| `browser.idle.memory` | Uses about 150 MB of memory while in use. | Utilise environ 150 Mo de mémoire pendant son utilisation. |
| `browser.runtime.body` | WebView2 is not installed, so the browser cannot start. Everything else works. | WebView2 n'est pas installé : le navigateur ne peut pas démarrer. Tout le reste fonctionne. |
| `sessions.empty` | No Claude Code session is running. | Aucune session Claude Code en cours. |
| `export.warning` | The file is not encrypted: anyone who opens it can read these projects. | Le fichier n'est pas chiffré : quiconque l'ouvre peut lire ces projets. |
| `export.suggest` | Everything is on this computer only. An export is your copy if the keychain is lost. | Tout est sur cet ordinateur uniquement. Un export est votre copie si le trousseau est perdu. |
| `import.safe` | Nothing will be deleted. Skipped records are the same as Acta's, or older. | Rien ne sera supprimé. Les éléments ignorés sont identiques à ceux d'Acta, ou plus anciens. |
| `firstrun.body` | A project is what you work on with Claude Code. Acta keeps its topics, decisions and notes. Start from a folder you have, or from a name alone. | Un projet, c’est ce sur quoi vous travaillez avec Claude Code. Acta en garde les sujets, les décisions et les notes. Partez d’un dossier que vous avez, ou d’un simple nom. |
| `firstrun.name` | Without a folder… | Sans dossier… |
| `folders.also_topic` | Also attached to topic {name}. | Également rattaché au sujet {name}. |
| `folders.also_epic` | Also attached to epic {name}. | Également rattaché à l'epic {name}. |
| `folders.located_for` | {folder} located for epic {name} and everything under it. | {folder} localisé pour l'epic {name} et tout ce qu'il contient. |

**New**, placed after the keys of their family:

| Key | English | French |
|---|---|---|
| `folders.also.tip` | A session started in this folder outside Acta opens on {level} and is told about both. | Une session lancée dans ce dossier hors d'Acta s'ouvre sur : {level}, et est informée des deux. |
| `settings.status.ready` | Acta is set up in Claude Code | Acta est configuré dans Claude Code |
| `settings.status.partial` | Setup incomplete: {n} of 3 steps done · Setup incomplete: {n} of 3 steps done | Configuration incomplète : {n} étape sur 3 faite · Configuration incomplète : {n} étapes sur 3 faites |
| `settings.status.unknown` | Could not check the setup | Impossible de vérifier la configuration |
| `settings.setup.what` | What setup changes | Ce que change la configuration |
| `settings.setup.details` | Setup installs Acta's plugin in Claude Code, adds two permission lines (Acta and its browser) and Acta's status line to ~/.claude/settings.json (after your own status line, if you have one), and turns Claude Code's own memory off in the open project's folders. Remove undoes all of it. | La configuration installe le plugin d'Acta dans Claude Code, ajoute deux lignes d'autorisation (Acta et son navigateur) et la ligne d'état d'Acta à ~/.claude/settings.json (après votre propre ligne d'état, si vous en avez une), et désactive la mémoire propre à Claude Code dans les dossiers du projet ouvert. Retirer annule tout cela. |
| `settings.chat_data` | Chat data | Données du chat |
| `settings.restore` | Restore... | Restaurer... |
| `prop.add_due` | Due date | Échéance |
| `prop.add_report_to` | Report to | À rapporter à |
| `meta.record` | {id} · Updated {when} by {author} | {id} · Modifié {when} par {author} |

`{a}` and `{b}` in `folders.also_two` and `folders.also_more` are `folders.also_name.*` strings (each name carries its level word, "topic Scrollback"); `folders.also_two` is for exactly two other owners, `folders.also_more` for three or more (`{n}` is at least 1, plural on `{n}`); one other owner keeps `folders.also_topic` / `folders.also_epic` (review of `gpui-engineer/gaps`, 2026-11-22). `{level}` in `folders.also.tip` is a `level.*` string ("Epic Terminal", « Epic Terminal »), which is why the French follows a colon. `prop.add_due` and `prop.add_report_to` label the hover-revealed add chips of an unset optional property (components-records.md 5, Properties block). `meta.record` is the one meta line under the properties block that replaces the Id and Updated rows; `{id}` is in `type.code`. `settings.setup.details` (the former text of `settings.setup.hint`) is the body behind "What setup changes", followed by `settings.plugin.hint`. The Settings rows Snapshots, Trash and Keyboard shortcuts take `settings.restore`, `common.open` and `common.open` as their buttons, so a label is never repeated on its own button.

### 10.4.11 Keys of contacts and the profile

New with contacts (2026-11-22; components-contacts.md 5, data.md 11 requests 22 and 23). Moved into 10.4 with the keys of 10.4.6 (branch `gpui-engineer/questions-ui`): `settings.profile*` before `settings.theme`, `cmd.contact*` and `cmd.profile_*` after the `cmd.*` keys of questions, `trash.*` after the trash keys, the `contact.*` and `contacts.*` families together after `person.*`.

**Replaced** in 10.4.6 (not to be moved into 10.4): `person.placeholder` by `contact.placeholder`; `person.open_count` by `contact.open_count`; `person.counter` (no counter: the picker stops at 80); `person.scope` by `contact.scope` and `contact.scope_projects`; `person.go` by `contact.go`; `cmd.person_go` by `cmd.contact_go`. Kept: `person.none`, `person.section.asked`, `person.section.report`, `person.empty`, `count.person_asked`, `count.person_report`.

In French, *contact* is masculine ("ajouté", "supprimé", "fusionné"); a contact's name is user text and in French always follows a colon (10.3), so sentences put it last. `{level}` is `contact.level.all` or a `level.project` / `level.epic` string; `{record}` is a record title as written; `{places}` is a list of `contact.move.place`, joined by ", " as 10.3 licenses, at most three, then `contact.move.more`.

`contact.lifted.project` replaces `contact.lifted` when the contact is lifted to a project rather than to all projects. `contact.lift_kept` (and `.project`) is the toast when a tree drag that lifted a contact is undone: the topic goes back, the contact stays at its wider level (review of `gpui-engineer/gaps`, 2026-11-22). `contact.meta_updated` replaces `contact.meta` once the contact changed after it was added. The `{field}` of `contact.move.place` is `prop.report_to` or `question.field.asked`. Agent-facing text (`ok C-12 Paul (P-1)`, `refused: no contact "Mari" here`, `User: Alexandre, Product designer`) is protocol, English only, and not in this catalogue (10).

### 10.4.12 Keys of memory quality (ADR 0015)

New with memory quality (2026-11-22; components-knowledge.md 5, Memory quality; components-records.md 5, Overview; screens.md 8.31 to 8.33). Moved into 10.4 and `catalogue.rs` when the UI was implemented (PLAN.md, Memory quality, phase 5; branch `gpui-engineer/memory-quality-ui`): `overview.to_check` in the place of `overview.memories`, `filter.to_check` and `filter.inactive` in the place of `filter.stale_memories`, `cmd.show_to_check` and `cmd.show_inactive` in the place of `cmd.show_stale_memories`, the other `cmd.kb_*` keys after `cmd.kb_to_document`, `history.*` after `history.created.memory`, the `kb.*` keys after `kb.no_results`.

**Removed** from 10.4 when they moved: `overview.memories`, `filter.stale_memories`, `cmd.show_stale_memories` (the 90-day count became "to check", which counts every reason the store computes and reads the verified date, not the last update).

**Reused**, not duplicated: Keep both is `contact.keep_both`; Move to epic / project in the notice are `kb.move_epic` and `kb.move_project`; Copied is `common.copied`; the stale-save notice is `conflict.notice`, `conflict.theirs`, `conflict.mine`; "Written by" is `kb.written.*`.

Notes. *Mémoire* is feminine and *document* masculine, hence the `.document` / `.memory` pairs wherever a participle agrees; conflicts, duplicates and merges concern memories only, so their strings are written in the feminine ("Celle-ci la remplace", "Fusionnée dans"). *Remplacés et obsolètes* and *élément* agree with a mixed set of documents and memories (masculine plural, as `import.safe` already uses *éléments*). "Retired" is the English state word and "Mark as no longer true" the act that produces it; French uses *obsolète* for both, since a literal "retirée" collides with *Retirer* (remove a folder). "Still true" is *toujours valable* rather than *vraie* so that one form fits both kinds. `{id}` is a knowledge id (`K-4`) in `type.code` as the meta line shows it, never translated; `{title}` and `{reason}` are what Claude Code or the human wrote, as written; `{file}` is a file name (the last path segment) and `{branch}` a branch as git has it, both in `type.code`; `{folder}` a working folder's name; `{topic}` a topic id (`T-12`) with its title as the tooltip; `{date}` the absolute date and `{when}` the long form of 10.2; `{days}` is always 90 or more, so the singular form is not needed. The reason lines have no final full stop (they are tooltip and notice lines, one per reason); the notice messages that are sentences do. Agent-facing text (`?old 140d`, `?dup K-4`, `ok K-4 verified (rev 3)`, `K-9 superseded by K-21 on 11-20`) is protocol, English only, and not in this catalogue (10).

### 10.4.13 Keys of zoom and section folds

New with zoom and section folds (2026-11-22; layout.md 4.9, components-records.md 5 Section fold, screens.md 8.34 and 8.35). The zoom keys are in 10.4 and `catalogue.rs` since `gpui-engineer/zoom-trash`, "Zoom: {value}" as `cmd.zoom_to` because `cmd.zoom` was already "Maximize focused area"; the `cmd.sections_*` and `section.*` keys are in 10.4 and `catalogue.rs` since `gpui-engineer/resume-folds`, with one key the build needed and this table lacked: `section.topics` "Topics" / « Sujets », the label of the topic table's fold toggle (the table had no header of its own). `{value}`, `{applied}` and `{chosen}` are percents in the form of 10.2 ("150%", "150 %" with U+202F). `{section}` is the section's own label key (`section.timeline`, ...), in French between « » because it is a name inside a sentence.

**Reused**, not duplicated: the folded Topics count is `table.count`; the stepper of the Zoom row is the Terminal text size row's.

| Key | English | French |
|---|---|---|
| `cmd.sections_collapse` | Collapse all sections | Replier toutes les sections |
| `cmd.sections_expand` | Expand all sections | Déplier toutes les sections |
| `section.fold` | Collapse {section} | Replier « {section} » |
| `section.unfold` | Expand {section} | Déplier « {section} » |
| `section.count.entries` | {n} entry · {n} entries | {n} entrée · {n} entrées |

### 10.4.14 Keys of the trash's selection and purge

New with the user's ruling of 2026-11-22 (components-app.md 5, Trash page; data.md 11, request 25; ADR 0006 amendment). In `catalogue.rs` with the `trash.*` family since `gpui-engineer/zoom-trash`, with one key the build needed and this table lacked: `count.items` "{n} item · {n} items" / « {n} élément · {n} éléments », the total that opens the body of "Empty the trash?". The project line uses `trash.project_content` for `{content}` ("31 topics, 12 notes"). Palette commands follow the toolbar: "Restore selected", "Delete selected permanently...", "Empty trash..." (on the trash page only).

Every row is now in 10.4.

### 10.4.15 Keys of the agent browser's developer tools

New with the user's request of 2026-11-22 (components-app.md 5, Agent browser). **Moved into 10.4** after the `browser.*` keys (branch `gpui-engineer/page-sessions`).

| Key | English | French |
|---|---|---|
| `browser.devtools` | Open developer tools | Ouvrir les outils de développement |
| `cmd.browser_devtools` | Agent browser: Open developer tools | Navigateur de l'agent : ouvrir les outils de développement |

### 10.4.16 Keys of "who writes what"

From the user's rule of 2026-11-22 (components-records.md 5, Who writes what; data.md 11, request 26). **Moved into 10.4** (branch `gpui-engineer/who-writes-what`): `state.empty` after `state.updated`, `capture.answer_chip` after `composer.hint`, `file.as_question`, `file.as_answer`, `inbox.answers`, `inbox.answered` and `inbox.asked` after `inbox.pick.as_entry` (the last two: the Filed list's line for a note filed on a project's question, which has no topic or epic to link to). Removed from 10.4: `state.placeholder`, `description.placeholder` (with its `.epic` and `.project` forms), `question.placeholder`, `question.answer_placeholder`, `question.log_decision`, `question.save_answer`, `questions.new`, `cmd.question_new`, `kb.new_document`, `kb.new_memory`, and the palette commands for New document and New memory.

### 10.4.17 Keys of page-bound tools and Claude Code (no project)

From the user's decisions of 2026-11-22 (layout.md 4.5.1, data.md 11 request 27). **Moved into 10.4** after `cmd.browser_devtools` (branch `gpui-engineer/page-sessions`); `terminal.restart_here`, `terminal.restart_in` and `cmd.restart_terminal` were removed. `tool.claude_none` is a two-form key in French, chosen by elision (one: « ce », other: « cet »). `{level}` is the `level.*` word ("Topic", "Epic", "Project"; in French « Sujet », « Epic », « Projet »), `{id}` the short id, `{title}` the record's title as written, `{folder}` a folder's name, `{n}` the instance number.

**Replaced** when it lands: `cmd.restart_terminal` ("Restart terminal here") by `cmd.claude_restart`; the terminal header's "Restart here" by `tool.restart_in` alone.

| Key | English | French |
|---|---|---|
| `tool.owner` | {level} {id} {title} | {level} {id} {title} |
| `tool.claude_n` | Claude {n} | Claude {n} |
| `tool.chat_n` | Chat {n} | Chat {n} |
| `tool.browser_n` | Browser {n} | Navigateur {n} |
| `tool.browser_for` | Browser for Claude {n} | Navigateur de Claude {n} |
| `tool.driven_by` | driven by Claude {n} | piloté par Claude {n} |
| `tool.claude_start` | Start Claude Code here | Démarrer Claude Code ici |
| `tool.claude_new` | New Claude Code session here | Nouvelle session Claude Code ici |
| `tool.claude_none` | No Claude Code on this {level_lower} | Pas de Claude Code sur ce {level_lower} · Pas de Claude Code sur cet {level_lower} |
| `tool.claude_none_base` | Starts in a new folder named after this project, made in {folder}, in your home folder. | Démarre dans un nouveau dossier au nom de ce projet, créé dans {folder}, dans votre dossier personnel. |
| `tool.claude_none_body` | Starts in {folder} with what this {level_lower} knows. | Démarre dans {folder} avec ce que sait ce {level_lower}. |
| `tool.no_owner` | Claude Code belongs to a project, an epic or a topic. Open one to start it or see its sessions. | Claude Code appartient à un projet, un epic ou un sujet. Ouvrez-en un pour le démarrer ou voir ses sessions. |
| `tool.chat_new` | New chat here | Nouveau chat ici |
| `tool.browser_new` | New browser here | Nouveau navigateur ici |
| `tool.restart_in` | Restart in {folder} | Redémarrer dans {folder} |
| `tool.limit` | {n} is the most on one page. | {n} au maximum sur une même page. |
| `tool.free` | Claude Code (no project) | Claude Code (sans projet) |
| `tool.free_context` | In your home folder, without Acta's context | Dans votre dossier personnel, sans le contexte d'Acta |
| `tool.free_title` | Claude Code without a project | Claude Code sans projet |
| `tool.free_body` | For work that needs no project: it starts in your home folder and knows nothing about Acta. | Pour un travail sans projet : il démarre dans votre dossier personnel et ne sait rien d'Acta. |
| `tool.free_start` | Start | Démarrer |
| `tool.free_new` | New Claude Code (no project) | Nouveau Claude Code (sans projet) |
| `cmd.claude_restart` | Restart Claude Code | Redémarrer Claude Code |

`{level_lower}` is the level word in lower case ("topic", « sujet »); the French form picks "cet" before "epic" (« cet epic »). The commands "Start Claude Code here", "New chat here" and "New browser here" use the `tool.*` labels above as their palette text.

### 10.4.20 Keys of files and commits

New with the Files and Commits views and the file viewer (2026-11-22; components-repo.md 5, wireframes 8.40 to 8.44). Numbered 10.4.20 to leave room for the sections other branches add meanwhile. Moved into 10.4 and `catalogue.rs` with the UI (branch `gpui-engineer/files-commits-ui`), with `files.link_outside`, `diff.not_downloaded`, `folders.open_vscode` and `folders.vscode_failed` (PLAN.md, Deliverables in the folder), at the end of the table rather than in the places first planned: `view.files` and `view.commits` after `view.sessions`, `cmd.toggle_files` and `cmd.toggle_commits` after `cmd.toggle_chat`, `folders.browse_files` and `folders.show_commits` after `folders.copy_path`, the other `cmd.*` keys after `cmd.folder_branch`, the `files.*`, `viewer.*`, `diff.*`, `commits.*` and `mention.*` families together after the `folders.*` keys.

**Reused**, not duplicated: Open `common.open`; Retry `common.retry`; Try again `common.try_again`; Copied `common.copied`; Copy path `folders.copy_path`; Show in Explorer / Reveal in Finder / Show in file manager `folders.show.*`; Set working folder... `folders.set`; Locate... `folders.locate`; Active `folders.active`; the chooser's groups `folders.group.*`; Show working folders `cmd.folders_show`; Branches / Remote branches `folders.git.local`, `folders.git.remote`; no git `folders.git.err.no_git`; Open settings `cmd.settings`; Fit / Actual size `attach.fit`, `attach.actual`; Previous file / Next file `attach.prev`, `attach.next`; the find count "3 of 12" `attach.position`. In the palette, "Show ignored files", "Show changed files only", "Show changes", "Show file history", "Mention in Claude Code", "Copy relative path", "Open in default app" and "Reveal in Files" are their `files.*` keys, "Previous change" / "Next change" `diff.prev_change` / `diff.next_change`, and the Show, Hide and Move commands of the two views come from the `{view}` keys of 10.4.1.

The git letters M, A, U, D, R, C, ref names, hashes, paths, file names and git's own messages (`{message}`) are never translated. *Commit* stays in French as git's word, as in 10.4.3 (*commiter*, *commité*), and so does *hash*. *Fichier* is masculine, *modification* feminine. `{size}`, `{before}` and `{after}` use the size format of components-attachments.md 5; `{seconds}` is a whole number and the French takes U+00A0 before "s"; the French "100 000" and "5 000" take U+202F (10.2). `viewer.too_large` puts the size after a colon in French, so the sentence never starts with a number. Counts take `tnum`.

### 10.4.21 Keys of Markdown rendering and the editor

From the user's request of 2026-11-22 (components-editor.md 5). The keys the renderer uses (`md.alert.*`, `md.copy_code`, `md.link_blocked`, `md.link_mismatch`, `md.link_open_host`, `md.image`, `md.image_blocked`) moved into 10.4 with the renderer (branch `gpui-engineer/markdown-render`), and the editor's (the link popover's, `md.paste_images_dropped`, the context menu's, `slash.text` and the `cmd.md_*` commands) with the editor UI (branch `gpui-engineer/editor-ui`), after `md.link_blocked`; the rest moved with the Electron app, `kb.rev_checked` and `kb.rev_unchecked` as `history.checked` and `history.unchecked`; numbered high so that sections added meanwhile by other work keep their numbers. The heading and list commands reuse `slash.h1` to `slash.h3`, `slash.bullets`, `slash.numbers`, `slash.tasks` and `slash.quote` as their palette, bubble and context-menu labels; "Copied" is `common.copied`. `{mod}` is the `Ctrl` / `Cmd` key name of 6.1 (`KeyName::Mod`), `{host}` a host name, `{slug}` a heading anchor and `{item}` a task's text as written (at most 60 characters, then "…"), none of them translated. The alert words name GitHub's alert kinds and are translated like any label; what follows them is content and is not.

The palette lists the `cmd.md_*` commands, the heading and list commands and Quote only while a Markdown editor has focus, each with its key from components-editor.md 5. In French the alert word Attention is the usual rendering of GitHub's "Warning" and Prudence of "Caution"; `md.image_blocked` agrees with *image* (feminine).

### 10.4.22 Keys of backups and reset

From the user's decisions of 2026-11-22 (ADR 0006 amendment; components-app.md 5, Back up dialog, Import and Reset). Moved into 10.4 and `catalogue.rs` with the implementation (branch `integration-engineer/passphrase-backup`). A backup is the only export and is always encrypted, so "export" becomes "back up" / *sauvegarder* in what the human reads: `cmd.export`, `settings.export.last`, `settings.export.never`, `export.title`, `export.too_large`, `export.choose`, `export.done`, `export.suggest`, `import.meta`, `import.files_missing`, `import.not_acta`, `import.too_large`, `keyloss.import` and `keyloss.limit` changed; `export.passphrase` is now the field's placeholder. Retired: `export.warning` (no plaintext file is written any more; the row in 10.4.10 above is history). New after `export.passphrase`: `export.passphrase.repeat`, `.short`, `.weak`, `.fair`, `.strong`, `.mismatch`; after `import.wrong_passphrase`: `import.damaged`, `import.open`, then the `reset.*` keys (with `reset.anyway` and `reset.unreachable` for unreachable folders); `count.files` and `count.contacts` after `count.memories` (the reset's counts); after `settings.export.never`: `settings.reset.label` and `settings.reset`. In French *sauvegarde* is feminine ("Une sauvegarde est votre copie"); the strength words agree with *phrase* (« Moyenne », « Solide »). `{n}` in `export.passphrase.short` is always 8. `{word}` in `reset.type` is `reset.word`, the word the human types, which is the language's own (« réinitialiser »), matched in either case.

### 10.4.23 Keys of meeting transcripts (ADR 0016)

New with ADR 0016 (components-transcripts.md 5). Moved into 10.4 and `catalogue.rs` with the implementation (branch `gpui-engineer/transcripts-ui`), after `diff.open_file`: the `transcript.*` keys, `count.transcripts`, `cmd.transcript_add`, `trash.kind_transcript`, `contact.use_participant` and `contact.in_transcripts`; after them, from the review of the UI branch: `transcript.err_read` (a file that cannot be opened or read), `transcript.add_person` (the `plus` tooltip) and the page's palette commands `cmd.transcript_rename`, `cmd.transcript_date`, `cmd.transcript_person` ("Copy command" is `ready.copy_command`, Mark as not processed and Delete transcript reuse their menu rows). `transcript.output_deleted` reads « Élément supprimé » in French: the deleted record may be of any kind.

### 10.4.24 Keys of the vault (ADR 0018)

New with the vault (2026-12-15; components-vault.md 5, wireframes 8.50 to 8.55), reworked the same day for the fitted page grid and for ADR 0018's amendment (Windows Hello and a recovery key on Windows, the master password on macOS and Linux, backups that open with their passphrase). Pending implementation: each key moves into 10.4 and `catalogue.rs` with the stage that draws it (ADR 0018, 12): the `vault.*` family after the `contact.*` and `contacts.*` families, `settings.vault*` after the Claude Code settings, `export.vault_included` and `import.*vault*` beside the backup keys, `count.vault_entries` after `count.contacts`, `trash.kind_vault` after `trash.kind_transcript`, and the `cmd.vault_*` commands after `cmd.contact*`. Numbered 10.4.24 after 10.4.23; 10.4.18 and 10.4.19 stay free for the branches that reserved them.

In French the vault is « Accès » and an entry « un accès » (the user's decision, 2026-12-16: French consultants call credentials « accès »; « coffre » and « entrée » are not used). *Accès* is masculine and invariable (« Accès supprimé », « Nouvel accès », « accès importés », « {n} accès » in both forms); the store as a whole is spoken of in the plural, « les accès », so its adjectives are masculine plural (« Les accès sont verrouillés », « Accès verrouillés », « Verrouiller les accès »), and creating it is « Activer les accès »; another installation's vault, met through a backup, is « un autre Acta »; Claude Code's access to an entry is « Autorisation de Claude Code », feminine (« Autorisation de Claude Code : activée »), so that it never reads as an entry; *mot de passe principal* masculine, *clé de récupération* feminine (« Je l'ai conservée », « Créée le »), the backup's passphrase always « phrase secrète »; Windows Hello is never translated, and « code PIN » is what Windows says in French; a username is always « nom d'utilisateur », a login (the kind) « compte », an API key « clé d'API » (feminine), a server « serveur », the kind itself « catégorie »; « empreinte » alone is Windows Hello's fingerprint, so a certificate's is always « empreinte SHA-256 », and an SSH key's passphrase is « phrase secrète de la clé », never the backup's bare « phrase secrète » (components-vault.md 5, Naming); strength words agree with *mot de passe* (« Faible », « Moyen », « Solide »). An entry's title, a host and a command are user or agent text, shown as written; sentences put them after a verb or a preposition that does not contract (« avec », « à » before a host). `{session}` is "Claude Code", or the instance name `tool.claude_n` ("Claude 2") when the page has several sessions; `{record}` is the session's page by its id ("T-42"), or `level.project` for a project page; `{title}` and `{id}` name the entry ("GitHub", "V-12"); `{site}` and `{host}` are hosts as the entry stores them; `{level}` is a `level.*` string or `contact.level.all`; `{time}` is the short time of 10.2; `{m_ss}` is minutes and seconds ("1:42"), `tnum`. Agent-facing text (`vault_list` lines, refusals such as `not allowed: ask the user to give Claude Code access to V-12 in Acta`) is protocol, English only, and not in this catalogue (10).

| Key | English | French |
|---|---|---|
| `vault.help` | Claude Code can use the entries you share with it. It never reads their values. | Claude Code peut utiliser les accès que vous partagez avec lui. Il n'en lit jamais les valeurs. |
| `vault.help_project` | Claude Code, working on this project, can use the entries you share with it. It never reads their values. | Claude Code, quand il travaille sur ce projet, peut utiliser les accès que vous partagez avec lui. Il n'en lit jamais les valeurs. |
| `vault.help_details` | Acta fills in or sends a value for Claude Code, so Claude Code never receives it. A command you allow it to run does receive it. While the vault is unlocked, a program running as you could read Acta's memory: lock the vault when you step away. | Acta saisit ou envoie la valeur à la place de Claude Code, qui ne la reçoit donc jamais. Une commande que vous l'autorisez à exécuter la reçoit, elle. Tant que les accès sont déverrouillés, un programme lancé sous votre compte pourrait lire la mémoire d'Acta : verrouillez les accès quand vous vous absentez. |
| `vault.new_here` | New entry here | Nouvel accès ici |
| `vault.col.access` | Claude Code | Claude Code |
| `vault.access.off` | Off | Désactivé |
| `vault.access.on` | On | Activé |
| `vault.access.tip` | Allowed: {uses} | Autorisé : {uses} |
| `vault.access.foreign` | From a backup | D'une sauvegarde |
| `vault.copy_totp` | Copy one-time code | Copier le code à usage unique |
| `vault.unlock_and_copy` | Unlock and copy password | Déverrouiller et copier le mot de passe |
| `vault.none.body` | Keep passwords, keys and certificates here, sealed until you unlock the vault. Claude Code can use the ones you share without reading them. | Gardez ici vos mots de passe, clés et certificats, scellés jusqu'à ce que vous déverrouilliez les accès. Claude Code peut utiliser ceux que vous partagez sans les lire. |
| `vault.prop.file_type` | Type | Format |
| `vault.prop.subject` | Subject | Sujet |
| `vault.prop.issuer` | Issuer | Émetteur |
| `vault.prop.serial` | Serial | Numéro de série |
| `vault.prop.fingerprint` | Fingerprint | Empreinte SHA-256 |
| `vault.prop.valid_from` | Valid from | Valide à partir du |
| `vault.prop.valid_until` | Valid until | Valide jusqu'au |
| `vault.cert.in_days` | in {n} day · in {n} days | dans {n} jour · dans {n} jours |
| `vault.cert.today` | today | aujourd'hui |
| `vault.cert.expired_ago` | expired {n} day ago · expired {n} days ago | expiré depuis {n} jour · expiré depuis {n} jours |
| `vault.cert.expires_short` | Expires {date} | Expire le {date} |
| `vault.cert.expired` | Expired | Expiré |
| `vault.site_normalised` | Saved as {site} | Enregistré comme {site} |
| `vault.meta_used` | {id} · Added {date} · Last used {when} | {id} · Ajouté le {date} · Utilisé {when} |
| `vault.meta_used_claude` | {id} · Added {date} · Last used {when} by Claude Code | {id} · Ajouté le {date} · Utilisé {when} par Claude Code |
| `vault.foreign_notice` | This entry came from another vault's backup. Its secrets wait for that backup's passphrase, recovery key or master password. | Cet accès vient de la sauvegarde d'un autre Acta. Ses secrets attendent la phrase secrète, la clé de récupération ou le mot de passe principal de cette sauvegarde. |
| `vault.decrypt_failed` | Some values of this entry could not be decrypted. They may be damaged. | Certaines valeurs de cet accès n'ont pas pu être déchiffrées. Elles sont peut-être endommagées. |
| `vault.names` | Names for Claude Code: {refs} | Noms pour Claude Code : {refs} |
| `vault.env.import` | Import .env file... | Importer un fichier .env... |
| `vault.env.count` | {n} variable · {n} variables | {n} variable · {n} variables |
| `vault.env.done` | Added {n} variable. · Added {n} variables. | {n} variable ajoutée. · {n} variables ajoutées. |
| `vault.env.plain_warning` | The file still holds every value in plain text. | Le fichier contient toujours chaque valeur en clair. |
| `vault.file.choose` | Choose file... | Choisir un fichier... |
| `vault.file.summary` | {name} · {size} | {name} · {size} |
| `vault.file.replace` | Replace file... | Remplacer le fichier... |
| `vault.file.save_as` | Save as... | Enregistrer sous... |
| `vault.file.saved_key` | Saved as {file}. Keep it off this computer: anything running as you, Claude Code included, can read files here. | Enregistré sous {file}. Gardez-le hors de cet ordinateur : tout ce qui s'exécute sous votre compte, Claude Code compris, peut lire les fichiers ici. |
| `vault.file.save_failed` | Could not save the file. {reason} | Impossible d'enregistrer le fichier. {reason} |
| `vault.key.paste` | Paste key | Coller la clé |
| `vault.key.paste_none` | The clipboard holds no private key. | Le presse-papiers ne contient aucune clé privée. |
| `vault.file.too_large` | This file is larger than 256 KB, the most the vault keeps. | Ce fichier dépasse 256 Ko, le maximum qu'un accès peut garder. |
| `vault.file.type.pem_pair` | Certificate and private key (PEM) | Certificat et clé privée (PEM) |
| `vault.file.type.pem_cert` | Certificate (PEM) | Certificat (PEM) |
| `vault.file.type.der` | Certificate (DER) | Certificat (DER) |
| `vault.file.type.pem_key` | Private key (PEM) | Clé privée (PEM) |
| `vault.file.type.p12` | PKCS#12 bundle | Conteneur PKCS#12 |
| `vault.file.type.ovpn` | OpenVPN profile | Profil OpenVPN |
| `vault.file.type.wireguard` | WireGuard configuration | Configuration WireGuard |
| `vault.file.type.kubeconfig` | Kubernetes config | Configuration Kubernetes |
| `vault.file.type.other` | File | Fichier |
| `vault.file.password_title` | Password of {file} | Mot de passe de {file} |
| `vault.file.password_body` | Acta needs it to read the certificate. It is kept sealed with the file. | Acta en a besoin pour lire le certificat. Il est gardé scellé avec le fichier. |
| `vault.file.open` | Open | Ouvrir |
| `vault.file.password_wrong` | Wrong password for this file. | Mot de passe incorrect pour ce fichier. |
| `vault.file.source_notice` | {file} is still on this computer, readable by anything running as you. | {file} est toujours sur cet ordinateur, lisible par tout ce qui s'exécute sous votre compte. |
| `vault.file.keep` | Keep it | Le garder |
| `vault.section.access` | Claude Code access | Autorisation de Claude Code |
| `vault.access.label` | Access | Autorisation |
| `vault.access.off_hint` | Claude Code does not know this entry exists. | Claude Code ne sait pas que cet accès existe. |
| `vault.access.on_hint` | Sessions working on {level} or below can ask to use it. Claude Code never receives the value. | Les sessions qui travaillent sur {level} ou en dessous peuvent demander à l'utiliser. Claude Code ne reçoit jamais la valeur. |
| `vault.access.on_hint_all` | Every Claude Code session can ask to use it. Claude Code never receives the value. | Toute session Claude Code peut demander à l'utiliser. Claude Code ne reçoit jamais la valeur. |
| `vault.uses.label` | Allowed uses | Utilisations autorisées |
| `vault.uses.none_hint` | Claude Code sees this entry but cannot use it yet. | Claude Code voit cet accès mais ne peut pas encore l'utiliser. |
| `vault.use.signin` | Sign in on its sites in Acta's browser | Se connecter à ses sites dans le navigateur d'Acta |
| `vault.use.signin_needs` | Add a site and a password first. | Ajoutez d'abord un site et un mot de passe. |
| `vault.use.http` | Send HTTPS requests to its hosts | Envoyer des requêtes HTTPS à ses hôtes |
| `vault.use.http_cert` | Send HTTPS requests to its hosts with this certificate | Envoyer des requêtes HTTPS à ses hôtes avec ce certificat |
| `vault.use.http_needs` | Add a host and a secret first. | Ajoutez d'abord un hôte et un secret. |
| `vault.use.http_cert_needs` | Add a host first. The file must hold the private key. | Ajoutez d'abord un hôte. Le fichier doit contenir la clé privée. |
| `vault.kind_hint.server` | Acta does not open SSH or remote desktop sessions for Claude Code yet: a command receives the values. Acta asks you every time, showing the exact command. | Acta n'ouvre pas encore de session SSH ou de bureau à distance pour Claude Code : une commande reçoit les valeurs. Acta vous le demande à chaque fois, en montrant la commande exacte. |
| `vault.kind_hint.database` | The command receives DATABASE_URL, DB_HOST, DB_PORT, DB_NAME, DB_USER and DB_PASSWORD, which Acta builds from these fields. Acta asks you every time, showing the exact command. | La commande reçoit DATABASE_URL, DB_HOST, DB_PORT, DB_NAME, DB_USER et DB_PASSWORD, construites par Acta à partir de ces champs. Acta vous le demande à chaque fois, en montrant la commande exacte. |
| `vault.kind_hint.env` | The command receives every variable of this entry. Acta asks you every time, showing the exact command. | La commande reçoit toutes les variables de cet accès. Acta vous le demande à chaque fois, en montrant la commande exacte. |
| `vault.kind_hint.note` | Claude Code cannot use a secret note: it is for you to read. | Claude Code ne peut pas utiliser une note secrète : elle n'est lisible que par vous. |
| `vault.use.run` | Run a command with it | L'utiliser dans une commande |
| `vault.use.run_hint` | The command receives the value. Acta asks you every time, showing the exact command. | La commande reçoit la valeur. Acta vous le demande à chaque fois, en montrant la commande exacte. |
| `vault.use.short.signin` | sign in | connexion |
| `vault.use.short.http` | HTTPS requests | requêtes HTTPS |
| `vault.use.short.run` | commands | commandes |
| `vault.hosts` | Hosts: {hosts} | Hôtes : {hosts} |
| `vault.hosts_same` | Same as its sites | Les mêmes que ses sites |
| `vault.hosts_reset` | Use its sites | Utiliser ses sites |
| `vault.host_https_only` | Requests go over HTTPS only. Type a host like api.github.com. | Les requêtes passent uniquement par HTTPS. Saisissez un hôte comme api.github.com. |
| `vault.ask.label` | Ask | Demander |
| `vault.ask.each` | Each time | À chaque fois |
| `vault.ask.session` | Once per session | Une fois par session |
| `vault.ask.hint` | Once per session: Allow for this session covers the rest of that session, until the vault locks. | Une fois par session : « Autoriser pour cette session » vaut pour le reste de la session, jusqu'au verrouillage des accès. |
| `vault.ask.run_always` | Running a command always asks. | Une commande demande toujours votre accord. |
| `vault.allowed_now` | {session} on {record}: {use}, for this session | {session} sur {record} : {use}, pour cette session |
| `vault.revoke` | Revoke | Révoquer |
| `vault.section.activity` | Activity | Activité |
| `vault.act.signin` | Sign in to {site} | Connexion à {site} |
| `vault.act.http` | {method} {url} | {method} {url} |
| `vault.act.run` | Run {command} | Exécution de {command} |
| `vault.act.line` | {outcome} · {session} on {record} · {when} | {outcome} · {session} sur {record} · {when} |
| `vault.act.access_on` | {author} turned Claude Code access on · {when} | {author} a activé l'autorisation de Claude Code · {when} |
| `vault.act.access_off` | {author} turned Claude Code access off · {when} | {author} a désactivé l'autorisation de Claude Code · {when} |
| `vault.act.uses_changed` | {author} changed what Claude Code may do · {when} | {author} a modifié ce que Claude Code peut faire · {when} |
| `vault.act.ask_changed` | {author} changed when Claude Code must ask · {when} | {author} a modifié quand Claude Code doit demander · {when} |
| `vault.act.hosts_changed` | {author} changed the hosts Claude Code may call · {when} | {author} a modifié les hôtes que Claude Code peut appeler · {when} |
| `vault.act.empty` | Claude Code has not asked to use this entry. | Claude Code n'a pas demandé à utiliser cet accès. |
| `vault.out.allowed` | Allowed | Autorisé |
| `vault.out.session` | Allowed for the session | Autorisé pour la session |
| `vault.out.by_session` | Allowed by an earlier answer | Autorisé par une réponse précédente |
| `vault.out.denied` | Denied | Refusé |
| `vault.out.timed_out` | Timed out | Délai dépassé |
| `vault.out.cancelled` | Cancelled: the session ended | Annulé : la session s'est terminée |
| `vault.out.wrong_site` | Refused: the page is not one of its sites | Refusé : la page n'est pas l'un de ses sites |
| `vault.recovery.print` | Print... | Imprimer... |
| `vault.unlock.for_request` | {session} on {record} is waiting to {use_phrase} with {title} ({id}). | {session} sur {record} attend de pouvoir {use_phrase} avec {title} ({id}). |
| `vault.use_phrase.signin` | sign in to {site} | se connecter à {site} |
| `vault.use_phrase.http` | send a request to {host} | envoyer une requête à {host} |
| `vault.use_phrase.run` | run a command | exécuter une commande |
| `vault.status.asking` | Vault: Claude Code is asking | Accès : Claude Code demande |
| `vault.status.requests` | Vault: {n} request · Vault: {n} requests | Accès : {n} demande · Accès : {n} demandes |
| `vault.req.signin` | {session} on {record} wants to sign in to {site} with {title} ({id}). | {session} sur {record} veut se connecter à {site} avec {title} ({id}). |
| `vault.req.signin_detail` | In {browser} · this sign-in: {fields}, for 2 minutes | Dans {browser} · cette connexion : {fields}, pendant 2 minutes |
| `vault.req.field.username` | username | nom d'utilisateur |
| `vault.req.field.password` | password | mot de passe |
| `vault.req.field.totp` | one-time code | code à usage unique |
| `vault.req.http` | {session} on {record} wants to send a request to {host} with {title} ({id}). | {session} sur {record} veut envoyer une requête à {host} avec {title} ({id}). |
| `vault.req.http_in_header` | in the {name} header | dans l'en-tête {name} |
| `vault.req.http_in_query` | in the address | dans l'adresse |
| `vault.req.http_in_body` | in the body | dans le corps |
| `vault.req.run` | {session} on {record} wants to run this command with {title} ({id}): | {session} sur {record} veut exécuter cette commande avec {title} ({id}) : |
| `vault.req.run_detail` | In {folder} · {mapping} | Dans {folder} · {mapping} |
| `vault.req.map` | {variable} ← {field} | {variable} ← {field} |
| `vault.req.base64` | {field} (base64) | {field} (base64) |
| `vault.req.run_detail_db` | In {folder} · DATABASE_URL, DB_HOST, DB_PORT, DB_NAME, DB_USER, DB_PASSWORD, built by Acta from the entry | Dans {folder} · DATABASE_URL, DB_HOST, DB_PORT, DB_NAME, DB_USER, DB_PASSWORD, construites par Acta à partir de l'accès |
| `vault.req.run_detail_env` | In {folder} · its {variables}: {names} | Dans {folder} · ses {variables} : {names} |
| `vault.req.http_client_cert` | with the certificate as client identity | avec le certificat comme identité client |
| `vault.req.run_warning` | This command receives this value. · This command receives these values. | Cette commande reçoit cette valeur. · Cette commande reçoit ces valeurs. |
| `vault.req.left` | {m_ss} | {m_ss} |
| `vault.req.left_tip` | Claude Code waits up to 2 minutes, then is told no. | Claude Code attend jusqu'à 2 minutes, puis reçoit un refus. |
| `vault.req.more` | {n} more waiting · {n} more waiting | {n} autre en attente · {n} autres en attente |
| `vault.req.more_tip` | Requests are answered oldest first. | Les demandes sont traitées de la plus ancienne à la plus récente. |
| `vault.req.unlock_first` | Unlock the vault to answer. | Déverrouillez les accès pour répondre. |
| `vault.req.timed_out` | {session} on {record} stopped waiting to {use_phrase}. It was told no. | {session} sur {record} a cessé d'attendre pour {use_phrase}. Il a reçu un refus. |
| `vault.allow` | Allow | Autoriser |
| `vault.allow_session` | Allow for this session | Autoriser pour cette session |
| `vault.deny` | Deny | Refuser |
| `vault.presence` | asks to use the vault | demande à utiliser un accès |
| `vault.badge` | Claude Code is waiting for the vault | Claude Code attend un accès |
| `vault.import.title` | Import passwords from “{file}” | Importer des mots de passe depuis « {file} » |
| `vault.import.meta` | {format} export · {entries} (`vault.count`) | Export {format} · {entries} |
| `vault.import.into` | Into | Dans |
| `vault.import.access_off` | Imported entries have Claude Code access off. | Les accès importés ont l'autorisation de Claude Code désactivée. |
| `vault.import.skipped` | {n} row has neither a password nor a note and is skipped. · {n} rows have neither a password nor a note and are skipped. | {n} ligne n'a ni mot de passe ni note et est ignorée. · {n} lignes n'ont ni mot de passe ni note et sont ignorées. |
| `vault.import.unknown` | Acta does not recognise this file. It reads CSV exports of Bitwarden, 1Password, KeePassXC, Chrome and Firefox, and Bitwarden's unencrypted JSON. | Acta ne reconnaît pas ce fichier. Il lit les exports CSV de Bitwarden, 1Password, KeePassXC, Chrome et Firefox, et le JSON non chiffré de Bitwarden. |
| `vault.import.confirm` | Import | Importer |
| `vault.import.done` | Imported {n} entry. · Imported {n} entries. | {n} accès importé. · {n} accès importés. |
| `vault.import.plain_warning` | The export file still holds every password in plain text. | Le fichier d'export contient toujours chaque mot de passe en clair. |
| `vault.import.keep` | Keep the file | Garder le fichier |
| `vault.import.trash` | Move it to the trash | Le mettre à la corbeille |
| `vault.import.trash_failed` | The file could not be moved to the trash. Delete it yourself: {path} | Le fichier n'a pas pu être mis à la corbeille. Supprimez-le vous-même : {path} |
| `vault.save_failed` | Could not save the vault entry. {reason} | Impossible d'enregistrer l'accès. {reason} |
| `vault.save_secret_failed` | Could not save the password. Type it again. | Impossible d'enregistrer le mot de passe. Saisissez-le à nouveau. |
| `settings.vault.import` | Import from another password manager | Importer depuis un autre gestionnaire de mots de passe |
| `settings.vault.import_hint` | Bitwarden, 1Password, KeePassXC, Chrome or Firefox export files. | Fichiers d'export de Bitwarden, 1Password, KeePassXC, Chrome ou Firefox. |
| `restart.installing` | Wait for {name} to be installed, then try again: Acta has to start again. | Attendez la fin de l’installation de {name}, puis réessayez : Acta doit redémarrer. |
| `recovery.failed` | The backup could not be imported, and Acta started empty. The database that does not open is kept as {file}. | La sauvegarde n’a pas pu être importée et Acta a démarré vide. La base qui ne s’ouvre pas est conservée sous le nom {file}. |
| `cmd.vault_entry_go` | Go to vault entry... | Aller à un accès... |
| `cmd.vault_import` | Import passwords... | Importer des mots de passe... |
| `cmd.vault_reveal` | Reveal password | Afficher le mot de passe |
| `cmd.vault_reveal.secret` | Reveal secret | Afficher le secret |
| `cmd.vault_reveal.note` | Reveal note | Afficher la note |
| `cmd.vault_generate` | Generate password... | Générer un mot de passe... |
| `cmd.vault_move` | Move vault entry to... | Déplacer l'accès vers... |
| `cmd.vault_change_kind` | Change kind... | Changer de catégorie... |
| `cmd.vault_env_import` | Import .env file... | Importer un fichier .env... |
| `cmd.vault_file_choose` | Choose file... | Choisir un fichier... |
| `overview.certs` | {n} certificate expires within 30 days · {n} certificates expire within 30 days | {n} certificat expire dans les 30 jours · {n} certificats expirent dans les 30 jours |
| `overview.certs_expired` | {n} certificate expired or expiring · {n} certificates expired or expiring | {n} certificat expiré ou bientôt expiré · {n} certificats expirés ou bientôt expirés |
| `cmd.vault_access_on` | Claude Code access: On | Autorisation de Claude Code : activée |
| `cmd.vault_access_off` | Claude Code access: Off | Autorisation de Claude Code : désactivée |
| `cmd.vault_request_show` | Show vault request | Afficher la demande d'accès |
| `cmd.vault_request_allow` | Allow vault request | Autoriser la demande d'accès |
| `cmd.vault_request_allow_session` | Allow vault request for this session | Autoriser la demande d'accès pour cette session |
| `cmd.vault_request_deny` | Deny vault request | Refuser la demande d'accès |

`vault.use_phrase.*` fills `{use_phrase}` in `vault.unlock.for_request` and `vault.req.timed_out`; `vault.use.short.*` fills `{uses}` and `{use}`, joined by ", " as 10.3 licenses for lists. `{fields}` in `vault.req.signin_detail` is a list of `vault.req.field.*` joined by ", ". `{browser}` is `tool.browser_n` or `tool.browser_for`. **Two-part strings, not plurals.** The test of 10.4 reads a cell with exactly one " · " as "one · other" (`crates/acta-app/src/i18n/mod.rs`, `expected`). These keys hold one string with one middle dot and must join its `one_string` list when they move into 10.4: `vault.meta`, `vault.req.signin_detail`, `vault.req.run_detail`, `vault.gen.strength`, `vault.act.access_on`, `vault.act.access_off`, `vault.act.uses_changed`, `vault.act.ask_changed`, `vault.act.hosts_changed`, and the three that take a count key, `vault.scope_project`, `vault.scope_all` and `vault.import.meta` (their `{entries}` is `vault.count`, as `import.meta` takes `count.projects`, and `import.meta` is on that list for the same reason). A count inside a string is always a count key, never a "one · other" cell of its own. `vault.foreign.skip` is « Plus tard » rather than « Ignorer », which would read as discarding the entries. `vault.import.format.*` are product names (Bitwarden, 1Password, KeePassXC, Chrome, Firefox, "Bitwarden JSON"), never translated, so they are not rows; so are the protocols "SSH" and "RDP" (only "Other" is a row, `vault.protocol.other`) and the engines "PostgreSQL", "MySQL", "SQL Server", "Oracle", "MongoDB". **Kinds** (2026-12-15, ADR 0018 amendment as revised; components-vault.md 5, Kinds): `vault.kind.token`, `vault.field.token`, `vault.copy_main.token` and `vault.col.sites` are **removed**, never built in the UI (replaced by `vault.kind.api_key`, `vault.field.secret`, `vault.copy_main.secret`, `vault.col.hosts`); the stored kind `api_token` of stage 1a reads as `vault.kind.api_key`, and its stored `password` field as `vault.field.secret` with "Copy secret" (the alias of ADR 0018's amendment). `vault.copy_main.login` ("Copy password") is also the main copy of a Server and a Database. `{ref}` and `{refs}` are names for Claude Code ("V-12.password"), protocol text in mono, never translated; `{lines}` is line numbers joined as 10.3 joins lists ("4 and 9", « 4 et 9 »); `{variables}` is `vault.env.count`; `{names}` in `vault.req.run_detail_env` is at most three names then ", +9". `{file}` is a file's name as written; `{size}` a size in KB with one decimal (10.2). `overview.certs` and `overview.certs_expired` move into 10.4 after `overview.questions_late`, the `cmd.vault_*` with the others. **Two-part strings**, add to the `one_string` list: `vault.file.summary`, `vault.req.run_detail_db`, `vault.req.run_detail_env` (the plural cells above, `vault.cert.*`, `vault.env.*`, `vault.req.run_warning` and `overview.certs*`, are "one · other" plurals and stay off it; `vault.req.run_detail` already is on it). `{mapping}` is `vault.req.map` items joined by ", ", a binary file's field as `vault.req.base64`; `{variable}` and `{field}` are protocol text in mono. Every "+N" overflow (names, variables) reuses `vault.sites_more`. A custom field's name for Claude Code is ASCII only (components-vault.md 5, Names for Claude Code). Copy, Reveal, Change and the other row actions of a secret take the field's own name in the palette ("Copy token", "Reveal token"): the palette's `cmd.vault_reveal` has the `.secret` and `.note` variants (rows above); `cmd.vault_generate` needs none, since only passwords are generated. **Platforms** (components-vault.md 5, Platform marks). Rows for Windows only (W): `vault.create.pin_title`, `vault.create.pin_body`, `vault.create.open_signin`, `vault.create.hello_body`, `vault.create.hello_failed`, `vault.recovery.title`, `vault.recovery.title_new`, `vault.recovery.body`, `vault.recovery.body_reset`, `vault.recovery.body_not_set`, `vault.unlock.hello_failed`, `vault.unlock.try_again`, `vault.hello_setup.*`, `settings.vault.hello*`, `settings.vault.recovery*`, `vault.replace_recovery_ellipsis`, `vault.make_recovery_ellipsis`, `vault.unlock_recovery_ellipsis`, `vault.replace.*`, `export.vault_opens_recovery`, `import.vault_new`, `cmd.vault_unlock_recovery`, `cmd.vault_replace_recovery`, `cmd.vault_make_recovery`, `vault.badge`. Rows for macOS and Linux only (M/L): `vault.create.body`, `vault.master_repeat`, `vault.master.*`, `vault.create.write_title`, `vault.create.write_body`, `vault.create.written`, `vault.create.back`, `vault.create.confirm`, `vault.creating`, `vault.master_setup.*`, `vault.change_master_ellipsis`, `vault.change.*`, `vault.changing`, `settings.vault.master`, `settings.vault.master_changed`, `export.vault_opens_master`, `import.vault_new_master`, `import.vault_new_choose`, `cmd.vault_change_master`. Every other row is drawn on the three systems (`vault.master` and `vault.unlock.wrong` included: Windows shows the master password dialog for a vault made on macOS or Linux that has no recovery key yet): the recovery-key form, the backup step's keys and the import lines of a locked backup can meet a vault made on the other system. A row marked for one platform still has both languages and moves into 10.4 like the others; only the code that draws it is platform-bound. **Removed** by the amendment, never built: `vault.unlock.hello` (Windows Hello is no longer a button beside a password: it is the unlock), `vault.unlock.hello_reset` (now `vault.recovery.body_reset`), `settings.vault.hello_hint`, `settings.vault.hello_unavailable` and `settings.vault.hello_failed` (the checkbox is gone: Windows Hello is not optional on Windows); and, with the fitted grid, `vault.locked_notice` (an auto-lock must change no height, so the Secrets header's slot and the rows say "Locked" instead of a notice that would appear above them). `vault.recovery.count` reads "1 of 24 words" for every count, so it is one string, not a plural; `vault.req.more` is a plural whose English forms are the same. `vault.recovery.file_name` is also the saved file's first line, and the file's name with ".txt" added; its other lines are the date (10.2) and the numbered words.

### 10.4.25 Keys of the page grid

From the user's decision of 2026-12-15 (DESIGN, Direction, amendment "pages use their width"; layout.md 4.2.2; typography.md 3.3). `doc.contents` is built and in 10.4 (2026-12-24). Pending implementation: `page.new_section`, to move into 10.4 and `catalogue.rs` after it.

| Key | English | French |
|---|---|---|
| `page.new_section` | New: {section} | Nouveau : {section} |

`doc.contents` heads the Contents region of a fitted document page (layout.md 4.2.2). `page.new_section` is the mark in the head's reserved slot that announces a section a remote write created (layout.md 4.2.2, Agent writes); `{section}` is the section's own header label (`transcript.section`, `section.*`), so French reads « Nouveau : Transcriptions »; it goes after `doc.contents` in 10.4.

**Removed** with the Reading width setting: `settings.reading_width`, `settings.reading_width.narrow`, `settings.reading_width.default`, `settings.reading_width.wide` and `cmd.reading_width` (rows of 10.4), and `settings.reading_width.hint` (10.4.10, never built; its row is gone from there).

**Reused**, not duplicated: the topic table's Current state column is headed by `section.state`; the inbox's Filed region by `inbox.filter.filed`, with its count as a number after the label, as every section header shows one. The questions, trash and contacts columns have no headers: their contents name themselves, as the commit list's do (components-repo.md 5.R).

### 10.4.26 Keys of handing topics over

From the user's request of 2026-12-16 (ADR 0006, amendment 2026-12-16; components-app.md 5, Hand over topics dialog). Moved into 10.4 and `catalogue.rs` with the implementation (branch `gpui-engineer/handover`): `cmd.handover` after `cmd.export`; `handover.title`, `handover.body`, `handover.count`, `handover.empty`, `handover.apart`, `handover.choose` and `handover.done` after `export.suggest`. After the review of 2026-12-16: `handover.count.epics` (only empty epics ticked), `handover.whole.one` and `handover.whole.many` (the count line when an epic goes whole; `{count}` is `handover.count`, `{epic}` the epic's title as written) after `handover.count`; `handover.done.epics` and `handover.too_large` (in place of `export.too_large`, which says to back up without files) after `handover.done`. The passphrase fields and their hints reuse the `export.passphrase*` keys. In French a handover is « transmettre » / « transmission », never « passation » (too formal) nor « export ». Reviewed by the product designer on 2026-12-16: the body says the file is a copy and that nothing changes on the sender's side ("takes over" alone read as a move); "apart from the file" read as "except the file" and became "separately"; the toast says the handover was saved, not "handed over", which happens only when the colleague receives it; the French avoids « il » for the colleague.

### 10.4.27 Keys of the menu bar and the command registry

Approved by the user on 2026-12-16 with menus.md 4.10. **Moved into 10.4** and `catalogue.rs` (branch `gpui-engineer/menus`), at the end of the table; the removed keys below are gone from both, with `folders.set_active` and `report.change` (their items now use `cmd.folder_active` and `cmd.report_set`, 4.10.6 rule 1), and `chat.more` is `common.more`. An English cell ending in "(M)" is the macOS form, as for `cmd.folder_show.*`; the `menu.app.*` and `menu.window.*` rows are the app menu and Window menu that only macOS has (menus.md 4.10.5).

| Key | English | French |
|---|---|---|
| `menu.file` | File | Fichier |
| `menu.edit` | Edit | Édition |
| `menu.view` | View | Affichage |
| `menu.view.m` | View (M) | Présentation |
| `menu.go` | Go | Aller |
| `menu.page` | Page | Page |
| `menu.tools` | Tools | Outils |
| `menu.window` | Window (M) | Fenêtre |
| `menu.help` | Help | Aide |
| `menu.button` | Menu | Menu |
| `menu.theme` | Theme | Thème |
| `menu.zoom` | Zoom | Zoom |
| `menu.set_status` | Set status | Définir le statut |
| `cmd.search` | Search... | Rechercher... |
| `cmd.quit` | Quit Acta | Quitter Acta |
| `cmd.about` | About Acta | À propos d'Acta |
| `cmd.select_all` | Select all | Tout sélectionner |
| `cmd.move_to` | Move to... | Déplacer vers... |
| `cmd.go_trash` | Go to trash | Aller à la corbeille |
| `cmd.inbox_open` | Show open notes | Afficher les notes à traiter |
| `cmd.inbox_filed` | Show filed notes | Afficher les notes classées |
| `cmd.unfile` | Unfile | Remettre à traiter |
| `cmd.new_branch` | New branch... | Nouvelle branche... |
| `cmd.clear_browser` | Clear browser data... | Effacer les données du navigateur... |
| `menu.app.settings` | Settings... (M) | Réglages... |
| `menu.app.services` | Services (M) | Services |
| `menu.app.hide` | Hide Acta (M) | Masquer Acta |
| `menu.app.hide_others` | Hide others (M) | Masquer les autres |
| `menu.app.show_all` | Show all (M) | Tout afficher |
| `menu.window.minimize` | Minimize (M) | Placer dans le Dock |
| `menu.window.zoom` | Zoom (M) | Zoom |

**Reused**, not duplicated: the menu items use the existing `cmd.*` labels of 10.4 (and the pending ones of 10.4.7 to 10.4.25: "New chat here", "New browser here", "Set up Claude Code", "Open document or memory...", "Show history" and the rest of interaction.md 6.1), `tab.close`, `tab.close_others`, `tab.reopen`, `tab.open_new`, `md.cut`, `md.copy`, `md.paste`, `cmd.md_paste_plain`, `entry.copy_markdown`, `entry.change_type`, `inbox.make_topic`, `inbox.file_to`, `meta.copy_id` (Copy id), `tree.rename` (Rename), `shortcuts.next_tab` and `shortcuts.previous_tab` (Next tab, Previous tab), `shortcuts.focus_projects`, `shortcuts.focus_page`, `shortcuts.focus_terminal`, `shortcuts.focus_chat` (the Focus commands; French « Aller à la zone des pages » kept, since « Aller à la page » would read as a place of the Go menu), `settings.release_notes` (Release notes), `chat.more` (More: the tooltip of every `ellipsis`; rename the key `common.more` when it moves into 10.4), `layout.menu` (the Layout submenu), `folders.title` (the Working folders submenu), the Overview section's header key (the Overview submenu), `common.delete`, `common.edit`.

**Removed**, with the registry: `cmd.trash` (replaced by `cmd.go_trash`); `shortcuts.next_area`, `shortcuts.previous_area` and `shortcuts.maximize` (their "(reserved)" forms: the commands exist, and the shortcuts page uses `cmd.next_area`, `cmd.prev_area`, `cmd.zoom`); `shortcuts.group.general` and `shortcuts.group.tabs` (the page groups by menu now, with the `menu.*` titles; `shortcuts.group.lists`, `.editors` and `.terminal` stay); `cmd.toggle_sidebar`, `cmd.toggle_terminal`, `cmd.toggle_chat`, `cmd.toggle_right`, `cmd.toggle_bottom`, `cmd.toggle_files`, `cmd.toggle_commits` (the palette says "{view}: Show" and "{view}: Hide" with `cmd.view_show` and `cmd.view_hide`, the areas included, menus.md 4.10.8 rule 3).

**Renamed in context menus to the command's label** (menus.md 4.10.6): the folder row's "Set as active here" to `cmd.folder_active`, the Report to row's "Change person..." to `cmd.report_set`.

**Moved into 10.4** with the build (added at the design review of 2026-12-16): `shortcuts.menu_bar`, the last row of the shortcuts page's Help group on Windows and Linux, keys `Alt` and `F10` (components-app.md 5, Keyboard shortcuts).

### 10.4.28 Keys of the backlog specs (2026-12-16)

Written with the specs that let every open PLAN.md item be built without waiting on design (branch `product-designer/backlog-specs`). Pending implementation: each group moves into 10.4 and `catalogue.rs` with the build that draws it, at the place its note says; a **changed** row replaces the text of a key already in 10.4. Rows marked (W), (M), (L) apply to Windows, macOS, Linux.

#### Handover and import (components-app.md 5, Hand over topics dialog, Import)

**Moved into 10.4** and `catalogue.rs` with the build (2026-12-24): `handover.whole.one` and `handover.whole.many` changed, `handover.whole.note` after them, `import.into*` after `import.meta`, the `import.change.*` family after `import.show_changes`. `{count}` is `handover.count`; `{epic}` and `{project}` are titles as written; `{old}` is the title the record has here; `{status}` is the status word of `status.*` (masculine in French, agreeing with *sujet* and *epic*); `{changes}` is the `import.change.*` facts joined by ", " (copy.md 10.3). `import.change.new` agrees with *sujet* and *epic*, both masculine. « À rapporter à » keeps its guillemets in French because the property's name would otherwise read as the start of a sentence. `import.change.renamed`'s French uses the colon form of 10.3 so that no article meets the title.

#### Knowledge: change kind and new document from file (components-knowledge.md 5)

| Key | English | French |
|---|---|---|
| `history.to_memory` | Changed to memory | Convertie en mémoire |
| `history.to_document` | Changed to document | Converti en document |
| `kb.kind.too_long` | A memory holds at most {max} characters, this document has {n}. | Une mémoire contient au plus {max} caractères, ce document en a {n}. |
| `kb.kind.branch` | A branch memory stays a memory. | Une mémoire de branche reste une mémoire. |
| `kb.kind.pair` | Settle the pair with {id} first. | Réglez d'abord la paire avec {id}. |
| `kb.unsaved` | Unsaved changes | Modifications non enregistrées |
| `kb.file_not_text` | {name} is not a text file. A document is made from a Markdown or text file. | {name} n'est pas un fichier texte. Un document se crée depuis un fichier Markdown ou texte. |
| `kb.file_too_large` | {name} is {size}; a document from a file holds at most 1 MB. | {name} fait {size} ; un document créé depuis un fichier fait au plus 1 Mo. |

`history.to_memory` agrees with the entry's new kind in French (*mémoire*, feminine; *document*, masculine), so these two need no `.document` / `.memory` variants. `{max}` is 800 and `{n}` the body's length, both `tnum`; `{id}` a `K-n`; `{size}` the size format of components-attachments.md 5. `kb.change_kind` left with the build of the Electron app (2026-12-25): the menus take `cmd.kb_to_memory` / `cmd.kb_to_document` (menus.md 4.10.6, rule 1).

#### Menu commands still to build (menus.md 4.10.13)

| Key | English | French |
|---|---|---|
| `cmd.viewer_fit` | Fit image | Ajuster l'image |
| `cmd.viewer_actual` | Image at actual size | Image en taille réelle |

Placement in 10.4: after `cmd.viewer_rendered`. The viewer strip keeps `attach.fit` and `attach.actual`, its own short words.

#### Attachments: earlier versions (components-attachments.md 5)

| Key | English | French |
|---|---|---|
| `attach.versions` | Open an earlier version | Ouvrir une version antérieure |
| `attach.versions_all` | All versions... | Toutes les versions... |
| `attach.version_name` | {stem} (version {date} {time}){ext} | {stem} (version du {date} {time}){ext} |
| `cmd.attachment_versions` | Open an earlier version... | Ouvrir une version antérieure... |

`attach.version_name` is a file name: `{date}` and `{time}` are `2026-11-21` and `14.05` in both languages, never localised (as `attach.pasted_name`); `{stem}` is the file's name without its extension and `{ext}` its extension with its dot, or nothing. Placement in 10.4: `attach.versions`, `attach.versions_all` and `attach.version_name` after `attach.open_failed`, `cmd.attachment_versions` after `cmd.attachment_open`.

#### Group folds (components-records.md 5, Group folds)

| Key | English | French |
|---|---|---|
| `group.fold` | Collapse group {name} | Replier le groupe {name} |
| `group.unfold` | Expand group {name} | Déplier le groupe {name} |

`{name}` is the group's header as shown ("Epic Terminal", "No epic", "All projects"); French needs no article since « groupe » carries the gender. Placement in 10.4: after `section.unfold`.

#### Transcripts: find, selection, the dialog's draft, the contact's section (components-transcripts.md 5, Follow-ups; components-contacts.md 5)

| Key | English | French |
|---|---|---|
| `cmd.transcript_find` | Find in transcript | Rechercher dans la transcription |
| `transcript.searching` | Searching... | Recherche... |

The find input reuses `viewer.find`, `attach.position` and `viewer.find_none`; the copy item `md.copy`. Placement in 10.4: `cmd.transcript_find` after the transcript page's commands, `transcript.searching` after `transcript.section`. `contact.section.transcripts` is built and in 10.4 (2026-12-24).

#### Settings > Network (components-app.md 5, Settings > Network; ADR 0019)

The keys (`settings.network*`, `settings.proxy*`, `net.*`, `cmd.proxy`, `cmd.network_test`) are in 10.4 and `catalogue.rs` since `claude/project-thread-perver`.

`{proxy}` is `host:port` as resolved, in `type.code`; `{variable}` the variable's name as set (`HTTPS_PROXY`, `ALL_PROXY`); `{entry}` the entry's id and title ("V-7 Proxy"), a link; `{issuer}` the certificate's issuer name as the system gives it; `{host}` a host name; `{s}` is 10; `{value}` one of the three segment labels; `{reason}` in `net.err.other` has any `user:password@` removed before display. *Proxy* is used as is in French, and the voice models are « modèles vocaux », as in `reset.voice_models`, (the word IT departments use). `net.err.ntlm` replaces ADR 0019's draft sentence, adapted to the place it shows (the setting row "above"); outside Settings (a model download) it is followed by `settings.network.link`, so "above" is not used there: that place uses `net.err.ntlm_elsewhere`.

`{settings}` in `net.err.ntlm_elsewhere` is `settings.network.link`, drawn as a link inside the sentence (its span marked in the formatted string, never a sentence built from fragments, 10.4.6).

#### Onboarding and the Guide (components-app.md 5, Onboarding, Guide)

| Key | English | French |
|---|---|---|
| `firstrun.step1` | Set up Claude Code | Configurer Claude Code |
| `firstrun.step3` | Start Claude Code | Démarrer Claude Code |
| `onboarding.title` | Getting started | Pour commencer |
| `onboarding.capture` | Capture a note | Saisir une note |
| `onboarding.triage` | Claude Code turns your notes into topics: use File with Claude Code in the inbox. | Claude Code transforme vos notes en sujets : utilisez Classer avec Claude Code dans la boîte de réception. |
| `cmd.guide` | Documentation | Documentation |
| `guide.next` | Next: {title} | Suite : {title} |
| `guide.chapters` | Chapters | Chapitres |

**Changed rows**: `firstrun.step1` (was "Connect Claude Code", now the command's name, and its `acta setup` hint is gone) and `firstrun.step3` (was "Open the terminal": the terminal opens with Claude Code in it, which is what the step is for). `onboarding.triage` names the inbox button by its label (`inbox.file`, « Classer avec Claude Code »), with the same words in both languages. Placement in 10.4: `onboarding.*` after `firstrun.*`, `cmd.guide` before `cmd.shortcuts`, `guide.next` and `guide.chapters` after `onboarding.*`. The chapters' titles are the files' own first headings, not catalogue rows.

#### File viewer selection (components-repo.md 5.R.4, Text)

| Key | English | French |
|---|---|---|
| `viewer.selection_too_large` | The selection is too large to copy (over 16 MB). | La sélection est trop grande pour être copiée (plus de 16 Mo). |

Placement in 10.4: after `viewer.find_none`.

#### Imports by Claude Code (components-app.md 5, Imports by Claude Code; ADR 0020)

Added 2026-12-24.

| Key | English | French |
|---|---|---|
| `tree.import_unread` | New import by Claude Code | Nouvel import de Claude Code |
| `imports.title` | Imports by Claude Code | Imports de Claude Code |
| `imports.hint` | Only the newest import of a project can be undone. | Seul l’import le plus récent d’un projet peut être annulé. |
| `imports.count` | {n} import · {n} imports | {n} import · {n} imports |
| `imports.show` | Show import | Afficher l’import |
| `imports.undo` | Undo import… | Annuler l’import… |
| `imports.notice.created` | Claude Code created this project from the folder {folder}: {records}. | Claude Code a créé ce projet à partir du dossier {folder} : {records}. |
| `imports.notice.filled` | Claude Code imported {records} into this project. | Claude Code a importé {records} dans ce projet. |
| `imports.notice.updated` | Claude Code updated {records} in this project. | Claude Code a mis à jour {records} dans ce projet. |
| `imports.state.undone` | undone | annulé |
| `imports.by` | {when} by {author} | {when} par {author} |
| `imports.parts` | {n} part, the last {when} · {n} parts, the last {when} | {n} partie, la dernière {when} · {n} parties, la dernière {when} |
| `imports.part` | Part {n} | Partie {n} |
| `imports.created` | Created | Créés |
| `imports.updated` | Updated | Mis à jour |
| `imports.kept` | {n} value kept as you had it · {n} values kept as you had them | {n} valeur gardée telle que vous l’aviez · {n} valeurs gardées telles que vous les aviez |
| `imports.kept_label` | Kept | Gardées |
| `imports.linked` | Linked folder | Dossier rattaché |
| `imports.records` | What it wrote | Ce qu’il a écrit |
| `imports.record_updated` | Updated | Mis à jour |
| `imports.undo_first` | Undo {id} first: it is newer. | Annulez d’abord {id} : il est plus récent. |
| `imports.undo_project` | Restore {project} from the trash first. | Restaurez d’abord ce projet depuis la corbeille : {project}. |
| `imports.undone_by` | Undone {when} by {author}. | Annulé {when} par {author}. |
| `imports.undone_gone` | Undone {when} by {author}. Its records were deleted permanently. | Annulé {when} par {author}. Ses éléments ont été supprimés définitivement. |
| `imports.show_trash` | Show in trash | Afficher dans la corbeille |
| `imports.empty.title` | No imports yet | Aucun import pour l’instant |
| `imports.empty.body` | When Claude Code fills a project from its folder and your notes, the import is listed here. | Quand Claude Code remplit un projet à partir de son dossier et de vos notes, l’import figure ici. |
| `imports.undo.title` | Undo import {id}? | Annuler l’import {id} ? |
| `imports.undo.project` | The project {project} goes to the trash, with everything in it. | Le projet {project} va à la corbeille, avec tout ce qu’il contient. |
| `imports.undo.records` | {n} record goes to the trash. · {n} records go to the trash. | {n} élément va à la corbeille. · {n} éléments vont à la corbeille. |
| `imports.undo.records_more` | {n} records go to the trash, {more} of them added since the import. | {n} éléments vont à la corbeille ; ajoutés depuis l’import : {more}. |
| `imports.undo.edited` | {n} of the import’s records was changed since it was written. · {n} of the import’s records were changed since they were written. | {n} élément de l’import a été modifié depuis. · {n} éléments de l’import ont été modifiés depuis. |
| `imports.undo.values` | {n} value goes back to what it was before the import. · {n} values go back to what they were before the import. | {n} valeur redevient ce qu’elle était avant l’import. · {n} valeurs redeviennent ce qu’elles étaient avant l’import. |
| `imports.undo.values_kept` | {n} value stays: it was changed since. · {n} values stay: they were changed since. | {n} valeur reste : elle a été modifiée depuis. · {n} valeurs restent : elles ont été modifiées depuis. |
| `imports.undo.contacts_kept` | {n} contact stays: it is named elsewhere. · {n} contacts stay: they are named elsewhere. | {n} contact reste : il est cité ailleurs. · {n} contacts restent : ils sont cités ailleurs. |
| `imports.undo.link` | The folder {folder} is no longer linked, and Acta’s settings for Claude Code are removed from it. | Le dossier {folder} n’est plus rattaché, et les réglages d’Acta pour Claude Code en sont retirés. |
| `imports.undo.link_only` | The folder {folder} is no longer linked. | Le dossier {folder} n’est plus rattaché. |
| `imports.undo.link_shared` | The folder {folder} is no longer linked here. It stays linked elsewhere in Acta, with its settings. | Le dossier {folder} n’est plus rattaché ici. Il reste rattaché ailleurs dans Acta, avec ses réglages. |
| `imports.undo.settings_only` | Acta’s settings for Claude Code are removed from the folder {folder}. | Les réglages d’Acta pour Claude Code sont retirés du dossier {folder}. |
| `imports.undo.settings_kept` | {n} setting stays: it was changed since. · {n} settings stay: they were changed since. | {n} réglage reste : il a été modifié depuis. · {n} réglages restent : ils ont été modifiés depuis. |
| `imports.undo.nothing` | Nothing of it is left to take back. It is marked undone. | Il n’en reste rien à reprendre. Il est marqué comme annulé. |
| `imports.undo.restore` | You can restore the import from the trash for 30 days. | Vous pouvez restaurer l’import depuis la corbeille pendant 30 jours. |
| `imports.undo.restore_values` | You can restore the records from the trash for 30 days, but not these values. | Vous pouvez restaurer les éléments depuis la corbeille pendant 30 jours, mais pas ces valeurs. |
| `imports.undo.values_lost` | Nothing goes to the trash: these values cannot be brought back afterwards. | Rien ne va à la corbeille : ces valeurs ne pourront pas être rétablies ensuite. |
| `imports.undo.confirm` | Undo import | Annuler l’import |
| `imports.undo.keep` | Keep import | Garder l’import |
| `imports.undo.changed` | This changed while you were reading. Check the numbers, then undo again. | Cela a changé pendant votre lecture. Vérifiez les nombres, puis relancez l’annulation. |
| `imports.undo.running` | Undoing… | Annulation… |
| `imports.undo.failed` | Could not undo the import. Nothing was changed. Try again. | Impossible d’annuler l’import. Rien n’a été modifié. Réessayez. |
| `imports.undo.unreachable` | The folder could not be reached; it keeps Acta’s settings for Claude Code. | Le dossier est injoignable ; il garde les réglages d’Acta pour Claude Code. |
| `imports.undone` | Import {id} undone. | Import {id} annulé. |
| `event.import_created` | Created by import {id} ({source}) | Créé par l'import {id} ({source}) |
| `event.import_updated` | Updated by import {id} ({source}) | Modifié par l'import {id} ({source}) |
| `meta.from_import` | From import {id} | De l'import {id} |
| `history.import` | Written by import {id} | Écrit par l’import {id} |
| `history.import_gone` | Written by an import | Écrit par un import |
| `overview.week.imports` | {n} import by Claude Code · {n} imports by Claude Code | {n} import de Claude Code · {n} imports de Claude Code |
| `onboarding.fill_tip` | Claude Code proposes an outline first. Nothing is written until you agree. | Claude Code propose d'abord un plan. Rien n'est écrit sans votre accord. |
| `onboarding.fill` | Fill from this folder | Remplir depuis ce dossier |
| `onboarding.fill_needs_setup` | Set up Claude Code first | Configurez d'abord Claude Code |
| `onboarding.fill_busy` | Claude Code is busy in this project’s session. Try again once it has finished. | Claude Code travaille dans la session de ce projet. Réessayez quand il aura terminé. |
| `cmd.imports_go` | Go to imports | Aller aux imports |
| `cmd.import_undo` | Undo import… | Annuler l’import… |
| `cmd.fill` | Fill from this folder with Claude Code | Remplir depuis ce dossier avec Claude Code |

`{id}` is the import's short id ("I-3"), a link where components-app.md 5 says so; `{records}` is `count.records`; `{counts}` and `{content}` are lists of counts joined by ", " (copy.md 10.3), from `count.projects`, `count.epics`, `count.topics`, `count.questions`, `count.notes`, `count.contacts`, `count.memories`, `count.documents`, `count.files`, `count.transcripts`, `count.vault_entries` and `section.count.entries`; `{source}` is a source label exactly as Claude Code gave it, never translated; `{folder}` a folder's name; `{more}` a number; `{what}` an import's id ("I-3"), or a record's id and title ("E-5 Kitchen"). *Import* is masculine in French; « Annuler » is also the French of Cancel (`common.cancel`), so the undo dialog's safe button is `imports.undo.keep`, never `common.cancel`: « Annuler » beside « Annuler l'import » would leave the person guessing which one does nothing. French uses « élément » for "record", as `import.safe` does. `imports.undo.records_more` and `imports.restored.values` are phrased in French so that a count of 1 needs no second agreement. The events agree with *sujet* (masculine). No string holds a " · " of its own: segments are joined by the view, so the plural split of 10.4 stays unambiguous. Placement in 10.4: `count.*` with the other counts; `tree.import_unread` after `tree.unread`; `event.import_*` after `event.report_cleared`; `meta.from_import` after `meta.copy_id`; `overview.week.imports` after `overview.week.new`; `history.import` after `history.merged`; `imports.*` after `import.open`; `trash.import*` and `trash.confirm_import` after `trash.kept_live` (they moved there with the undone import's row on the Trash page, 2026-12-24, with `count.records`, `count.epics`, `count.questions`, `count.vault_entries` and `imports.restored*`; `trash.confirm_separate`, `trash.kept_live_tip`, `trash.parent_first` and `trash.not_restored` moved there with the Trash page, 2026-12-24, and `trash.restored_with_epic`, which nothing used, was removed); `onboarding.fill_*` after `onboarding.triage`; `cmd.imports_go` before `cmd.go_trash`, `cmd.import_undo` after `cmd.import`, `cmd.fill` after `cmd.setup`.
