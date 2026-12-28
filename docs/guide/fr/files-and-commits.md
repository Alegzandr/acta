# Fichiers et commits

Acta montre les fichiers et l’historique git de vos dossiers de travail, à côté du travail auquel ils appartiennent. Il ne fait que les lire : les fichiers sont modifiés par votre agent, par git ou par votre propre éditeur.

## Dossiers de travail

Un dossier de travail est l’endroit où travaille votre agent. Un projet en a généralement un. Un epic ou un sujet peut avoir le sien, par exemple un worktree git pour une fonctionnalité.

- Page › Dossiers de travail › Ajouter un dossier de travail… en ajoute un.
- Page › Dossiers de travail › Changer de dossier actif… choisit celui où démarre votre agent. Il peut aussi utiliser les autres.
- Pour changer leur ordre, faites glisser une ligne dans Page › Dossiers de travail › Afficher les dossiers de travail, ou utilisez `Alt+Up` et `Alt+Down` sur elle.
- Une page sans dossier propre utilise ceux de son epic, puis ceux de son projet.
- Un projet qui n’en a aucun en reçoit un quand votre agent y démarre pour la première fois : `acta-projects` dans votre dossier personnel, puis le nom du projet. Pour en utiliser un autre, choisissez Page › Dossiers de travail › Définir le dossier de travail… avant.

Un worktree git ne demande rien : Acta le reconnaît par son dépôt principal. Pour attribuer un worktree à un sujet, voir [Rattacher un dossier](command-line.md#rattacher-un-dossier).

Si un dossier a été déplacé, Acta indique « Introuvable sur cet ordinateur ». Choisissez « Localiser… » et montrez-lui le nouvel emplacement.

Outils › Ouvrir dans VS Code ouvre le dossier actif dans VS Code.

## Pull, fetch et branches

Le sous-menu Dossiers de travail de la page permet aussi de faire un pull ou un fetch, ou de changer de branche. Un pull ne fait qu’avancer la branche : si votre branche et la branche distante ont divergé, Acta ne change rien et le dit.

Acta ne demande jamais de mot de passe git. Si le dépôt distant en demande un, connectez-vous d’abord avec git.

## Les commits de votre agent

Vous décidez, pour chaque dossier, jusqu’où votre agent peut aller. Utilisez Page › Dossiers de travail › Définir le mode de commit… :

| Mode | Ce que fait l’agent |
|---|---|
| Manuel | Il ne commite et ne pousse que si vous le demandez |
| Commit | Il commite chaque modification terminée et testée |
| Commit et push | Il pousse ensuite, jamais en force. Il s’arrête si un push échoue. |

Le mode manuel est celui de départ. Dans les réglages du dossier, vous pouvez aussi :

- autoriser les commits automatiques sur la branche par défaut, ce qui est désactivé au départ ;
- commiter en votre nom seulement. Sinon, le message du commit porte une ligne `Co-Authored-By` avec le nom de l’agent, que vos collègues voient.

Dans les deux modes automatiques, Acta vérifie chaque commande git de l’agent avant qu’elle s’exécute, et refuse :

- un commit sur la branche par défaut, comme `main`, sauf si vous l’avez autorisé ;
- un push en force, ou qui supprime une branche ;
- `--no-verify`, qui sauterait vos propres hooks git.

En mode Commit et push, Acta refuse aussi un push vers la branche par défaut, sauf si vous y avez autorisé les commits : cela autorise aussi le push. En mode Commit, un push ordinaire n’est pas automatique : ce sont les autorisations de l’agent qui décident.

En mode manuel, Acta ne vérifie pas : l’agent a pour consigne de vous attendre, et ses propres autorisations s’appliquent.

Chaque dossier a son propre mode, y compris un worktree attribué à un sujet. Les vérifications valent aussi pour l’agent lancé dans votre propre terminal, dans un dossier rattaché à Acta. Elles ne portent pas sur les commandes que vous tapez, et seule la branche par défaut est surveillée, pas `develop` ni une branche de version. Elles ne protègent pas votre dépôt : gardez les règles de branche de votre serveur git.

<!-- only with: codex -->
### Avec Codex

Ces vérifications demandent que les hooks d’Acta soient approuvés : tapez `/hooks` dans Codex pour les voir. Les règles sont gardées dans Acta : rien n’est écrit dans le dossier pour Codex.

<!-- only with: claude -->
### Où les règles sont écrites pour Claude Code

Elles sont dans le fichier `.claude/settings.local.json` du dossier, qu’Acta tient à l’écart de git.

## La vue Fichiers

`Mod+Shift+E` montre les fichiers du dossier de la page. Les fichiers modifiés depuis le dernier commit sont signalés.

- Cliquez sur un fichier pour le lire dans un onglet. Le Markdown et les images s’affichent comme tels.
- `Mod+F` filtre par nom.
- Les fichiers ignorés par git sont masqués. Le menu de la vue peut les afficher.
- Un clic droit sur un fichier permet de l’ouvrir dans son application, de copier son chemin ou de voir son historique.

Dans le lecteur, le code est en couleurs, et ce qui a changé dans un fichier aussi. `Mod+G` va à une ligne.

Quand une décision, une note ou un document nomme un fichier du dossier, comme `src/webhook.ts` ou `src/webhook.ts:42`, son nom est un lien : un clic ouvre le fichier, à cette ligne. Un nom qui n’est pas dans le dossier reste un simple mot.

## La vue Commits

`Mod+Shift+G` montre l’historique, avec ses branches. Sélectionnez un commit pour voir son message et ses fichiers, et choisissez un fichier pour voir ce qui a changé.

- La première ligne, « Modifications non commitées », montre le travail en cours.
- Filtrez par branche, ou par message, auteur ou hash.
- `Mod+C` copie le hash du commit sélectionné.
