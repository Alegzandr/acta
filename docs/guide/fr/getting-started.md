# Premiers pas

Acta suit vos projets et donne à votre agent IA la mémoire de ces projets. Vous écrivez des notes et prenez les décisions. L’agent classe les notes, consigne ce qu’il fait et tient chaque sujet à jour.

## Acta en une minute

Un client appelle : l’export est en panne, et Marie doit dire si les données peuvent sortir d’Europe.

1. Vous l’écrivez dans une note, en une ligne.
2. Votre agent la classe : un sujet pour la panne, une question pour Marie. Il vous demande avant d’écrire.
3. Vous lancez l’agent sur le sujet. Il connaît déjà le contexte, et consigne ce qu’il trouve et ce que vous décidez.
4. Une semaine plus tard, la page du sujet dit où en sont les choses, et la réponse en retard de Marie est en haut du projet.

Six mots suffisent pour lire la suite de ce guide :

| Mot | Ce que c’est |
|---|---|
| Projet | Un client, un produit ou une étude. Il a en général un dossier sur votre ordinateur, mais peut s’en passer. |
| Sujet | Un travail qui a un début et une fin. |
| Epic | Un groupe de sujets, pour un domaine plus large. Facultatif. |
| Note | Ce que vous écrivez au vol. Elle attend dans la boîte de réception du projet jusqu’à son classement. |
| Entrée | Une ligne du journal d’un sujet : un avancement, une décision ou une discussion. |
| Question | Ce que vous attendez d’apprendre, de qui, et pour quand. |

## Ce qu’il vous faut

- Windows 10 ou 11, macOS 13.5 ou plus récent, ou Linux (x86_64).
- Un agent de code, avec votre propre abonnement. Un seul suffit : le premier écran demande lequel vous utilisez.

Un **agent de code** est un assistant IA qui travaille sur votre ordinateur : il lit les fichiers d’un dossier, en écrit d’autres et lance des commandes, en vous demandant d’abord. Il a été conçu pour les développeurs, mais il classe des notes, lit des réunions et rédige des documents tout aussi bien. Le chat de la même marque, dans votre navigateur, ne suffit pas : il ne peut pas atteindre Acta. Acta installe l’agent pour vous.

Acta lui-même est gratuit et ne demande aucun compte.

Les menus et les boutons portent le nom de l’agent que vous utilisez. Ce guide écrit « votre agent » à sa place.

<!-- only with: codex gemini -->
### Quel agent, avec quel abonnement

| Agent | Vous vous connectez avec | Programme qu’Acta installe |
|---|---|---|
| Claude Code | Un forfait Claude payant : Pro, Max, Ultra, Team ou Enterprise. Le gratuit ne suffit pas | Claude Code |
| Codex | Votre compte ChatGPT. Un forfait payant permet davantage : voir [ce que chacun comprend](https://learn.chatgpt.com/docs/pricing.md) (en anglais) | Codex CLI |
| Gemini | Votre compte Google. Un compte personnel gratuit suffit | Antigravity CLI, le programme de Google pour travailler avec Gemini sur un ordinateur |

Ils font le même travail dans Acta. Pour les quelques différences, voir [Claude Code, Codex et Gemini](agent.md#claude-code-codex-et-gemini).

## Installer

Acta s’installe pour vous seul, sans droits d’administrateur, et s’ouvre à la fin de l’installation.

**Sous Windows**, ouvrez le menu Démarrer, tapez `powershell` et appuyez sur `Enter`. Collez cette ligne et appuyez sur `Enter` :

```powershell
irm https://github.com/Alegzandr/acta/releases/latest/download/install.ps1 | iex
```

**Sous macOS**, appuyez sur `Cmd+Space`, tapez `terminal` et appuyez sur `Enter`. Sous Linux, ouvrez un terminal. Collez cette ligne et appuyez sur `Enter` :

```sh
curl -fsSL https://github.com/Alegzandr/acta/releases/latest/download/install.sh | sh
```

Vous préférez télécharger un fichier, ou un avertissement s’affiche ? La [page d’installation](https://acta.alegzandr.com/fr/install/) explique les deux.

## Votre premier projet

Au premier lancement, indiquez l’agent que vous utilisez à côté de « Votre agent ». Ensuite :

- **Vous travaillez dans un dossier** : choisissez « Choisir un dossier » et indiquez le vôtre. Le projet prend son nom, et vous pourrez le renommer. Acta ne modifie pas vos fichiers.
- **Vous n’avez pas de dossier**, pour une étude ou les demandes d’un client : choisissez « Sans dossier… » et tapez un nom. Si votre agent a besoin d’un dossier plus tard, Acta en crée un dans `acta-projects`, dans votre dossier personnel (sous Windows, `C:\Users\votre nom`).

Pour ajouter un autre projet, utilisez Fichier › Nouveau projet… ou le `+` à côté de « Projets ». Si vous travaillez pour plusieurs clients, créez [un projet pour chacun](clients.md).

## Préparer votre agent

Tant qu’il manque quelque chose, le premier écran affiche « Prêt pour votre agent ». Paramètres › Votre agent l’affiche toujours. Quatre points sont vérifiés :

| Ligne | À quoi cela sert |
|---|---|
| Votre agent | À tout ce qu’il fait. Requis. |
| Connecté | À la même chose. Le bouton ouvre l’agent dans le terminal d’Acta, puis votre navigateur pour la connexion. Une fois suffit. |
| Git | À garder l’historique du code. Recommandé aux développeurs. |
| GitHub CLI | Aux pull requests et aux issues sur GitHub. Facultatif. |

Chaque outil manquant a un bouton pour l’installer, ou pour ouvrir sa page de téléchargement. Acta montre d’abord la commande exacte, et n’exécute rien sans votre clic.

## Relier Acta à votre agent

Utilisez Outils › Configurer votre agent. Acta montre ce qui va changer et vous demande de confirmer. L’agent peut dès lors lire et écrire dans Acta. S’il vous demande une fois si vous faites confiance aux « hooks » d’Acta, dites oui : ce sont eux qui lui présentent votre sujet quand il démarre, et qui vérifient ses commits.

Pour tout annuler, choisissez « Retirer de votre agent » dans Paramètres › Votre agent. Vos projets restent. Le détail de ce qui change est dans [Ce que change la configuration](agent.md#ce-que-change-la-configuration).

## Pour commencer

1. Choisissez « Saisir une note » en haut de la barre latérale gauche, ou appuyez sur `Mod+N`. Écrivez une idée, un bug ou une demande, et choisissez « Ajouter ». La note va dans la boîte de réception.
2. Ouvrez la boîte de réception du projet, dans la barre latérale gauche, et choisissez « Classer avec votre agent ». Il propose des sujets pour vos notes, dans le terminal qui s’ouvre. Dites oui, ou dites ce qu’il faut changer.
3. Ouvrez un sujet et choisissez « Lancer votre agent », en haut de sa page. Il connaît déjà le sujet : dites-lui ce que vous voulez, avec vos mots. Par exemple :

> Lis le sujet, puis demande-moi ce qu’il te faut savoir avant de commencer.

> Compare les trois fournisseurs de ce dossier et écris le résultat dans un fichier Word, `fournisseurs.docx`.

Au fil du travail, votre agent écrit sur le sujet son avancement et ses décisions. À votre retour, la page du sujet vous dit où en sont les choses. Les fichiers qu’il crée sont dans le dossier du projet : Page › Dossiers de travail montre où.

Vos données ne sont que sur cet ordinateur : une fois lancé, [faites une sauvegarde](data.md#sauvegarder) de temps en temps.

## Mises à jour

Acta cherche une nouvelle version à chaque lancement, l’installe et redémarre tout seul. Si le téléchargement est lent, Acta s’ouvre tout de suite et la mise à jour s’installe à un lancement suivant. Aide › Notes de version dit ce qui a changé.

## Ensuite

- [Projets, epics et sujets](records.md) : ce que montre chaque page
- [Notes et boîte de réception](notes.md) : écrire maintenant, classer plus tard
- [Travailler avec votre agent](agent.md) : les sessions, les commandes, ce qu’il lit et écrit
- [Problèmes et questions](help.md) : quand quelque chose n’est pas là où vous l’attendez
