# La ligne de commande

`acta` fait dans un terminal, ou dans un script, une partie de ce que fait l’application. Vous n’en avez jamais besoin pour utiliser Acta.

La commande vient avec l’application. Sous Windows, elle est prête dans tout nouveau terminal. Sous macOS et Linux, Acta la place dans `~/.local/bin` à son premier lancement : ajoutez ce dossier à votre `PATH` si votre shell ne la trouve pas. `acta --help` montre toutes les commandes, et `acta link --help` en explique une.

## Rattacher un dossier

Après la [configuration](getting-started.md#relier-acta-à-votre-agent), votre agent connaît Acta dans n’importe quel terminal, s’il démarre dans un dossier rattaché à un projet. Pour rattacher le dépôt git où vous êtes, ou le dossier courant hors de git :

```sh
acta link
```

Sans aucun projet, cette commande en crée un, au nom du dossier. S’il n’y en a qu’un, elle le prend. S’il y en a plusieurs, elle les affiche avec leurs numéros, pour que vous en nommiez un :

```sh
acta link --project P-1
```

Pour détacher le dossier, utilisez `acta link --remove`.

Tapez `acta link` dans votre propre terminal, sans passer par votre agent : il ne peut pas choisir un de vos projets pour un nouveau dossier. Quand il lance `acta`, il ne voit que le projet de sa session. Démarré dans un dossier qui n’est pas rattaché, il n’en a pas, et `acta` répond alors pour le dossier où la commande est lancée.

### Les worktrees git

Un worktree d’un dépôt rattaché est reconnu tout seul. Pour l’attribuer à un sujet ou à un epic, et que l’agent y démarre avec ce résumé, lancez dans le worktree :

```sh
acta link --topic T-42
acta link --epic E-3
```

## Configurer votre agent

Ces commandes font la même chose que Outils › Configurer votre agent, et l’annulent :

```sh
acta setup
acta setup --remove
```

<!-- only with: codex gemini -->
### Pour Codex ou Gemini

Nommez l’agent. Sans nom, la commande concerne Claude Code.

```sh
acta setup --for codex
acta setup --for gemini
acta setup --remove --for codex
```

## Ajouter un document

Dans le dossier du projet, cette commande ajoute un texte à ses [connaissances](knowledge.md) :

```sh
acta kb import architecture.md
```

## Sauvegarder et importer

`acta export` fait une [sauvegarde](data.md#sauvegarder), la même que Fichier › Sauvegarder….

```sh
acta export mon-travail.acta-backup
acta export client.acta-backup --project P-1 --no-files
acta import mon-travail.acta-backup --dry-run
```

La phrase secrète est demandée, et jamais affichée. `--no-files` laisse de côté les fichiers joints. `--dry-run` dit ce qu’un import changerait, sans rien écrire.

### Sauvegarder à heure fixe

Acta ne crée pas de fichier de sauvegarde tout seul, mais votre système peut le faire. `--passphrase-stdin` lit la phrase secrète sur la première ligne de l’entrée, pour qu’elle n’apparaisse jamais dans la commande. Sous macOS et Linux, mettez ceci dans un script, `acta-sauvegarde.sh`. Remplacez la première commande par celle de votre gestionnaire de mots de passe qui affiche un mot de passe :

```sh
#!/bin/sh
mkdir -p "$HOME/sauvegardes"
votre-gestionnaire lire acta-sauvegarde |
  "$HOME/.local/bin/acta" export "$HOME/sauvegardes/acta-$(date +%F).acta-backup" --passphrase-stdin
```

Faites-le ensuite lancer par cron, launchd, un timer systemd ou, avec un script à lui, le Planificateur de tâches de Windows. Acta peut être ouvert ou fermé.

- Lancez-le une fois à la main, puis vérifiez le fichier avec `acta import … --dry-run`. Un échec se termine par un code de sortie autre que 0.
- Sous Linux, la clé de la base de données est dans le gestionnaire de mots de passe du système, ouvert seulement pendant votre session : choisissez une heure où vous êtes connecté.
- Chaque fichier demande un nouveau nom : `acta export` refuse d’en remplacer un. Supprimez les anciens vous-même.
- Dans un script, les accès sont verrouillés : sur un autre ordinateur, il faudra aussi votre clé de récupération ou votre mot de passe principal pour les ouvrir.

## Les instantanés

```sh
acta snapshot list
acta snapshot restore latest
```

Lisez [Instantanés](data.md#instantanés) avant d’en restaurer un : il remplace tout.
