# Travailler avec votre agent

Acta fait tourner votre agent de code dans son propre terminal et lui donne ce qu’il doit savoir de votre travail. En retour, l’agent tient Acta à jour. Pour l’installation, voir [Préparer votre agent](getting-started.md#préparer-votre-agent).

Les menus et les boutons portent le nom de l’agent que vous utilisez. Ce guide écrit « votre agent » à sa place. Si vous en utilisez plusieurs, ils parlent des agents en général.

## Lancer une session

Ouvrez un projet, un epic ou un sujet, puis utilisez Outils › Démarrer votre agent ici. Il démarre dans le dossier de travail de la page et reçoit un court résumé : le sujet, son état, ses dernières décisions, ses questions en suspens et les connaissances qui s’appliquent.

Une session appartient à la page d’où vous l’avez lancée. Allez sur une autre page, et le terminal montre les sessions de cette page. Les premières continuent de tourner. Une page peut avoir jusqu’à quatre sessions.

- ``Ctrl+` `` ou `Mod+Shift+J` affiche le terminal. Le même raccourci le masque.
- `Ctrl+PageDown` et `Ctrl+PageUp` passent d’une session de la page à l’autre.
- Outils › Redémarrer votre agent relance la session.

Quand Acta redémarre, les sessions qui tournaient reprennent leur conversation. Pour repartir de zéro à chaque fois, désactivez « Reprendre la dernière conversation de chaque page » dans Paramètres › Votre agent.

### Dans votre propre terminal

Après la configuration, votre agent connaît aussi Acta dans tout autre terminal, s’il démarre dans un dossier rattaché à un projet, un epic ou un sujet. Pour rattacher le dépôt git où vous êtes, ou le dossier courant hors de git :

```sh
acta link
```

Sans aucun projet, cette commande en crée un, au nom du dossier. Si vous en avez plusieurs, Acta les énumère et vous demande d’en nommer un : `acta link --project P-1`.

### Sans projet

Outils › Nouvelle session de votre agent (sans projet) lance une session dans votre dossier personnel, sans le contexte d’Acta. Utilisez-la pour ce qui ne relève d’aucun projet.

## Ce que votre agent lit

Il reçoit le résumé de la page d’où il a été lancé, et peut chercher le reste : sujets, journaux, documents, questions, contacts et fichiers joints. Il travaille sur un sujet à la fois, et lit donc peu, sauf si la tâche en demande plus.

Il voit aussi votre nom et votre fonction, indiqués dans Paramètres › Profil.

## Ce que votre agent écrit

- Des entrées dans le journal : avancement, décisions et discussions.
- L’état actuel et le statut d’un sujet.
- Des sujets, des epics et des questions.
- Des mémoires et des documents dans les [connaissances](knowledge.md).

Tout cela porte le nom de l’agent, et vous pouvez le modifier, l’annuler ou le supprimer. Certaines choses ne relèvent que de vous : vider la corbeille, sauvegarder, importer, et fixer les règles de commit.

Si une page est ouverte quand votre agent y écrit, le nouveau texte apparaît à sa place. Votre lecture n’est pas déplacée.

## Les commandes de la session

Tapez-les dans la session. Voici comment Claude Code les écrit :

| Commande | Ce qu’elle fait |
|---|---|
| `/acta:init` | Remplit Acta à partir de ce dossier et de vos notes, après votre accord. Un dossier non rattaché reçoit son projet |
| `/acta:triage` | Classe les notes de la boîte de réception, après votre accord |
| `/acta:transcript` | Tire d’une [transcription de réunion](transcripts-and-voice.md) des décisions, des questions et des sujets |
| `/acta:message` | Écrit un e-mail ou un message Teams, que vous relisez dans Acta puis [ouvrez dans Outlook ou Teams](people.md#écrire-à-quelquun) |
| `/acta:wrap` | Consigne ce qui a été fait, met l’état à jour et vous dit ce qui a été écrit |

Vous pouvez aussi demander avec vos mots : « consigne cette décision », « ajoute une question pour Marie », « retiens qu’ici on indente avec des tabulations ».

## Remplir un projet en une fois

Sur un projet vide qui a un dossier de travail, choisissez « Remplir depuis ce dossier », ou lancez la commande `init` ci-dessus. Votre agent lit le dossier, et les notes ou les exports que vous lui indiquez, puis montre un plan : epics, sujets, questions, contacts et connaissances. Rien n’est écrit sans votre accord. Dans un dossier qui n’a pas encore de projet, il en crée un et y rattache le dossier.

Relancez-le plus tard et il met à jour ce qu’il a écrit. Ce que vous avez modifié dans Acta reste tel quel.

Aller › Aller aux imports liste chaque import et ce qu’il a écrit. « Annuler l’import… » envoie ses éléments à la corbeille et rétablit les valeurs qu’il avait changées. Seul l’import le plus récent d’un projet peut être annulé, et la corbeille le restaure en entier.

## Suivre vos sessions

Affichage › Sessions de votre agent montre toutes les sessions qui tournent dans un dossier rattaché, dans Acta ou ailleurs. Chacune est au travail, vous attend, ou est inactive. De là, vous pouvez ouvrir sa page. Pour une session dans Acta, vous pouvez aussi afficher son terminal ou la terminer.

Sous Windows, Acta peut aussi clignoter dans la barre des tâches quand une session vous attend. Le réglage est dans Paramètres › Votre agent.

## Utilisation du forfait

La barre d’état peut montrer quelle part de votre forfait est utilisée, sur 5 heures et sur 7 jours. Les chiffres viennent de votre agent, après la première réponse d’une session. Avec Claude Code, il faut un forfait Pro, Max ou Ultra.

## Le chat

`Mod+Shift+H` ouvre le chat de votre agent, comme claude.ai, dans un panneau à côté de votre travail. Vous vous connectez avec votre propre compte. Acta ne lit jamais la page.

Connectez-vous de préférence par e-mail : la connexion Google ou Apple peut y être refusée. Pour vous déconnecter, utilisez Outils › Se déconnecter et effacer les données du chat….

## Le navigateur de l’agent

Votre agent peut ouvrir des pages web dans Acta : votre site local, ou un site auquel vous vous êtes connecté à cet endroit. Affichez-le avec Affichage › Navigateur de l’agent.

- Vous voyez chaque action au moment où elle a lieu, et vous pouvez cliquer et taper vous-même dans la page.
- **Arrêter votre agent** l’arrête aussitôt. Il doit alors vous demander avant de continuer.
- Quand il a besoin de vous, pour une connexion par exemple, il le demande. Faites-le dans la page, puis choisissez « Terminé ».
- Il n’ouvre jamais un chat, comme claude.ai.

Ce navigateur a ses propres connexions, séparées de celles du chat et de votre navigateur habituel. « Effacer les données du navigateur… », dans le menu de la vue, les supprime.

### Plusieurs profils

Un profil a ses propres connexions : deux comptes sur le même site, un accès administrateur, un environnement d’essai. Créez-en autant que vous voulez avec le bouton à droite de l’adresse, et nommez-les comme vous voulez. Changer de profil rouvre la page avec les connexions de cet autre profil.

Le reste est commun à tous les profils, y compris à ceux que vous créerez : les extensions, leurs réglages, le chat et votre agent. Rien n’est à refaire.

### Les extensions Chrome

Ajoutez une extension dans Paramètres › Navigateur, avec l’adresse de sa page dans le Chrome Web Store. Level up for Dynamics 365 est proposé d’office. Acta dit ce que l’extension pourra lire avant de l’installer. Vous seul pouvez en installer une.

Elle apparaît à droite de l’adresse, dans tous les profils. Pour la couper dans un seul, ouvrez son menu dans les paramètres. Les nouvelles versions s’installent toutes seules, sauf si elles demandent plus de droits : Acta attend alors votre accord.

Certaines extensions utilisent des fonctions de Chrome qu’Acta n’a pas. Le dialogue les nomme.

<!-- only with: codex gemini -->
## Claude Code, Codex et Gemini

Acta fonctionne avec trois agents, chacun avec votre propre abonnement :

| Agent | Abonnement | Programme |
|---|---|---|
| Claude Code | Claude | Claude Code |
| Codex | ChatGPT | Codex CLI |
| Gemini | Compte Google | Antigravity CLI |

Un seul suffit. Choisissez-le au premier lancement, ou plus tard dans Paramètres › Votre agent › Autres agents. Acta ne montre pas ceux que vous n’avez pas choisis. Pour en changer, ajoutez l’autre, puis choisissez « Désactiver » à côté du premier.

Quelques points diffèrent :

- **Les commandes.** Dans Codex, tapez `$acta:triage` au lieu de `/acta:triage`, et de même pour les autres. Avec Gemini, demandez avec vos mots : « utilise le skill triage du plugin acta ».
- **Les hooks.** Codex demande une fois si vous approuvez les hooks d’Acta. Sans eux, Acta ne peut ni l’informer au démarrage ni voir quand il vous attend. Gemini ne dit pas à Acta qu’il demande une autorisation : sa session apparaît alors au travail.
- **L’utilisation du forfait.** Acta la montre pour Claude Code et Codex. Gemini ne la communique pas.
- **Le chat.** Ceux de Claude et de ChatGPT s’ouvrent dans le panneau. Celui de Gemini s’ouvre dans votre navigateur, car Google ne permet pas de se connecter dans une autre application.

Avec plusieurs agents activés :

- « Démarre par défaut » choisit celui que lancent les boutons. Le `+` du terminal lance n’importe lequel.
- Ils partagent tout dans Acta. Lancez-en un autre sur le même sujet, et il reçoit en résumé ce que le premier a écrit.
- Avec Codex, le même `+` propose « Relire avec Codex les changements non commités » : un second regard sur ce qu’un autre agent a fait.

Pour ne plus en utiliser un, choisissez « Désactiver » à côté de son nom. Ses sessions se ferment et le plugin d’Acta en est retiré. Ce qu’il a écrit reste.
