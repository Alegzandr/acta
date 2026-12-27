# Premiers pas

Acta suit vos projets et donne à votre agent de code la mémoire de ces projets. Vous écrivez des notes et prenez les décisions. L’agent classe les notes, consigne ce qu’il fait et tient à jour l’état de chaque sujet.

## Ce qu’il vous faut

- Windows 10 ou 11, macOS 13.5 ou plus récent, ou Linux (x86_64).
- Un agent de code, avec votre propre abonnement. Un seul suffit : le premier écran demande lequel vous utilisez. Les menus et les boutons portent alors son nom, là où ce guide écrit « votre agent ».

Acta lui-même ne demande aucun compte.

## Installer

Acta s’installe pour vous seul, sans droits d’administrateur, et s’ouvre à la fin de l’installation.

Sous Windows, dans PowerShell :

```powershell
irm https://github.com/Alegzandr/acta/releases/latest/download/install.ps1 | iex
```

Sous macOS et Linux, dans un terminal :

```sh
curl -fsSL https://github.com/Alegzandr/acta/releases/latest/download/install.sh | sh
```

Les versions d’Acta ne sont pas signées. Si vous téléchargez plutôt un fichier avec un navigateur, Windows ou macOS peut afficher un avertissement au premier lancement. La [page d’installation](https://github.com/Alegzandr/acta/blob/main/docs/install.md) (en anglais) explique quoi faire.

## Votre premier projet

Un projet est un dossier sur lequel vous travaillez avec votre agent. Au premier lancement, indiquez l’agent que vous utilisez à côté de « Votre agent », puis choisissez « Choisir un dossier » et indiquez le vôtre. Le projet prend le nom du dossier ; vous pourrez le renommer. Acta ne modifie pas vos fichiers.

Pour ajouter un autre projet, utilisez Fichier › Nouveau projet… ou le `+` à côté de « Projets », puis « Choisir un dossier ». Un projet sans dossier n’a besoin que d’un nom : tapez-le au même endroit. `Mod+O` passe d’un projet à l’autre.

Un projet peut aussi avoir plusieurs dossiers, et un epic ou un sujet peut avoir le sien. Voir [Dossiers de travail](files-and-commits.md#dossiers-de-travail).

## Préparer votre agent

Tant qu’il manque quelque chose, le premier écran affiche « Prêt pour votre agent ». Paramètres › Votre agent l’affiche toujours. Quatre points sont vérifiés :

| Ligne | À quoi cela sert |
|---|---|
| Votre agent | À tout ce qu’il fait. Requis. |
| Connecté | À la même chose. Vous vous connectez une fois, avec votre propre abonnement, dans le terminal d’Acta. |
| Git | Aux commits et aux branches. Recommandé. |
| GitHub CLI | Aux pull requests et aux issues sur GitHub. Facultatif. |

Chaque outil manquant a un bouton pour l’installer. Acta montre d’abord la commande exacte, et n’exécute rien sans votre clic.

## Relier Acta à votre agent

Utilisez Outils › Configurer votre agent. Acta montre ce qui va changer et vous demande de confirmer. La configuration ajoute à l’agent le plugin d’Acta : ses outils, ses skills et ses hooks.

Pour tout annuler, ouvrez Paramètres › Votre agent et choisissez « Retirer de votre agent ». Vos projets restent dans Acta.

<!-- only with: claude -->
### Ce qui change dans Claude Code

Dans `~/.claude/settings.json`, la configuration ajoute :

- trois autorisations, pour que Claude Code utilise les outils d’Acta, le navigateur de l’agent et les outils des accès sans demander à chaque fois ;
- des règles qui interdisent aux outils de fichiers de Claude Code de lire ou de modifier les fichiers de données d’Acta ;
- la ligne d’état d’Acta.

Si vous avez déjà une ligne d’état, elle reste affichée en premier. La configuration désactive aussi la mémoire propre à Claude Code dans les dossiers du projet ouvert : ce qu’il apprend est ainsi gardé dans Acta, où vous pouvez le lire.

Vous pouvez faire la même chose depuis un terminal, avec `acta setup` et `acta setup --remove`.

<!-- only with: codex gemini -->
### Ce qui change dans Codex et Gemini

La configuration y installe le plugin d’Acta, et rien d’autre. Codex demande une fois si vous approuvez ses hooks : acceptez-les. Depuis un terminal, nommez l’agent : `acta setup --for codex`, et `acta setup --remove --for codex` pour l’annuler. Pour Gemini, écrivez `gemini` à la place.

## Pour commencer

1. Appuyez sur `Mod+N` et écrivez une note : une idée, un bug, une demande. `Mod+Enter` l’enregistre dans la boîte de réception.
2. Ouvrez la boîte de réception avec `Mod+I` et choisissez « Classer avec votre agent ». Il propose des sujets pour vos notes et attend votre accord.
3. Ouvrez un sujet et lancez votre agent dessus, avec Outils › Démarrer votre agent ici. Il démarre dans le dossier du projet et connaît déjà le sujet.

Au fil du travail, votre agent écrit sur le sujet son avancement et ses décisions. À votre retour, la page du sujet vous dit où en sont les choses.

## Mises à jour

Acta cherche une nouvelle version à chaque lancement, l’installe et redémarre tout seul. Si le téléchargement est lent, Acta s’ouvre tout de suite et la mise à jour s’installe à un lancement suivant. Aide › Notes de version dit ce qui a changé.

<!-- only with: claude -->
### Mises à jour de Claude Code

Acta met aussi Claude Code à jour à chaque lancement, en arrière-plan. Une session déjà ouverte garde sa version jusqu’à ce que vous la redémarriez. Si vous avez installé Claude Code avec winget ou Homebrew, Acta attend qu’aucune session ne soit ouverte. Pour choisir vous-même le moment, désactivez « Mettre à jour Claude Code au lancement d’Acta » dans Paramètres › Claude Code. Acta n’y touche pas non plus quand `DISABLE_AUTOUPDATER` est défini dans les réglages de Claude Code.

Une conversation qui se poursuit passe à la version actuelle de son modèle : celle qui tournait sur un ancien Opus continue avec le dernier. Pour rester sur une version, nommez-la dans la session avec `/model`, par exemple `/model claude-opus-5-5`. Claude Code l’utilise alors aussi pour les nouvelles conversations, jusqu’à ce que vous en choisissiez une autre.

## Ensuite

- [Projets, epics et sujets](records.md)
- [Les notes et la boîte de réception](notes.md)
- [Travailler avec votre agent](agent.md)
