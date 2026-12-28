# Travailler avec votre agent

Acta fait tourner votre agent dans son propre terminal et lui dit ce qu’il doit savoir de votre travail. En retour, l’agent tient Acta à jour. Pour l’installer, voir [Préparer votre agent](getting-started.md#préparer-votre-agent).

## Lancer une session

Ouvrez un projet, un epic ou un sujet, puis choisissez « Lancer votre agent » en haut de sa page. Le terminal s’ouvre, et l’agent reçoit un court **résumé** : le sujet, son état, ses dernières décisions, ses questions en suspens et les connaissances qui s’appliquent. Tapez ce que vous voulez, avec vos mots.

Une session appartient à la page d’où vous l’avez lancée. Allez sur une autre page, et le terminal montre les sessions de cette page. Les premières continuent de tourner. Une page peut en avoir jusqu’à quatre.

- Affichage › Terminal, ou ``Ctrl+` ``, affiche et masque le terminal.
- `Ctrl+PageDown` et `Ctrl+PageUp` passent d’une session de la page à l’autre.
- Outils › Redémarrer votre agent relance la session. La première session de la page reprend sa conversation, les autres en commencent une nouvelle.
- Quand une session est ouverte, le `+` du terminal en ouvre une autre, avec une nouvelle conversation.

Quand Acta redémarre, les sessions qui tournaient reprennent leur conversation. Pour repartir de zéro à chaque fois, désactivez « Reprendre la dernière conversation de chaque page » dans Paramètres › Votre agent.

Pour ce qui ne relève d’aucun projet, utilisez Outils › Nouvelle session de votre agent (sans projet). Pour utiliser votre agent dans votre propre terminal, voir [Rattacher un dossier](command-line.md#rattacher-un-dossier).

## Demander

Le plus souvent, dites-le simplement :

- « consigne cette décision : on garde l’ancienne adresse jusqu’en mars »
- « ajoute une question pour Marie : qui signe le contrat ? »
- « retiens qu’ici on indente avec des tabulations »
- « qu’est-ce qui est encore bloqué dans ce projet ? »

## Les commandes de la session

Elles font un travail plus long en une fois. Voici comment Claude Code les écrit :

| Commande | Ce qu’elle fait |
|---|---|
| `/acta:init` | Remplit Acta à partir de ce dossier et de vos notes, après votre accord. Un dossier non rattaché reçoit son projet |
| `/acta:triage` | Classe les notes de la boîte de réception, après votre accord |
| `/acta:transcript` | Tire d’une [transcription de réunion](transcripts-and-voice.md) des décisions, des questions et des sujets |
| `/acta:message` | Écrit un e-mail ou un message Teams, que vous relisez dans Acta puis [ouvrez dans Outlook ou Teams](people.md#écrire-à-quelquun) |
| `/acta:wrap` | Consigne ce qui a été fait, met l’état à jour et vous dit ce qui a été écrit |

<!-- only with: codex gemini -->
### Dans Codex et Gemini

| Agent | Comment les lancer |
|---|---|
| Codex | Tapez `$` à la place de `/` : `$acta:triage`, `$acta:wrap`, et ainsi de suite. |
| Gemini | Demandez avec des mots : « utilise le skill triage du plugin acta ». Les noms sont les mêmes : init, triage, transcript, message, wrap. |

## Ce que votre agent lit

Il reçoit le résumé de la page d’où il a été lancé, et peut chercher le reste **du même projet** : sujets, journaux, documents, questions et fichiers joints. Les outils d’Acta ne lui donnent rien de vos autres projets, sauf les contacts et les accès que vous avez ouverts à « tous les projets ».

Il voit aussi votre nom et votre fonction, indiqués dans Paramètres › Profil. Ce qu’il lit va chez son fournisseur : voir [Ce qui sort de cet ordinateur](privacy.md#ce-qui-sort-de-cet-ordinateur).

## Ce que votre agent écrit

- Des entrées dans le journal : avancement, décisions et discussions.
- L’état actuel et le statut d’un sujet.
- Des sujets, des epics et des questions.
- Des mémoires et des documents dans les [connaissances](knowledge.md).

Tout cela porte le nom de l’agent, et vous pouvez le modifier, l’annuler ou le supprimer. Le classement des notes et le remplissage d’un projet attendent votre accord. Le reste s’écrit au fil du travail, pour que vous n’ayez pas à approuver chaque ligne.

Certaines choses ne relèvent que de vous : vider la corbeille, sauvegarder, importer, et fixer les règles de commit.

## Remplir un projet en une fois

Sur un projet vide qui a un dossier de travail, choisissez « Remplir depuis ce dossier ». Votre agent lit le dossier, et les notes ou les exports que vous lui indiquez, puis montre un plan : epics, sujets, questions, contacts et connaissances. Rien n’est écrit sans votre accord.

Relancez-le plus tard, avec la commande `init` ci-dessus, et il met à jour ce qu’il a écrit. Ce que vous avez modifié dans Acta reste tel quel.

Aller › Aller aux imports montre ce qui a été écrit de cette façon. « Annuler l’import… » l’envoie à la corbeille et rétablit les valeurs qui avaient changé. Seul le plus récent d’un projet peut être annulé.

## Suivre vos sessions

Affichage › Sessions de votre agent montre toutes les sessions qui tournent dans un dossier rattaché, dans Acta ou ailleurs. Chacune est au travail, vous attend, ou est inactive. De là, vous pouvez ouvrir sa page, afficher son terminal ou la terminer.

Sous Windows, Acta peut aussi clignoter dans la barre des tâches quand une session vous attend. Le réglage est dans Paramètres › Votre agent.

## Utilisation du forfait

La barre d’état peut montrer quelle part de votre forfait est utilisée, sur 5 heures et sur 7 jours. Les chiffres viennent de votre agent, après la première réponse d’une session. Avec Claude Code, il faut un forfait Pro, Max ou Ultra.

## Ce que change la configuration

<!-- only with: claude -->
### Ce que change la configuration dans Claude Code

La configuration ajoute le plugin d’Acta : ses outils, ses skills et ses hooks. Dans `~/.claude/settings.json`, elle ajoute aussi :

- trois autorisations, pour que Claude Code utilise les outils d’Acta, le navigateur de l’agent et les outils des accès sans demander à chaque fois ;
- des règles qui interdisent aux outils de fichiers de Claude Code de lire ou de modifier les fichiers de données d’Acta ;
- la ligne d’état d’Acta. Si vous en avez déjà une, elle reste affichée en premier.

Elle désactive aussi la mémoire propre à Claude Code dans les dossiers du projet ouvert : ce qu’il apprend est ainsi gardé dans Acta, où vous pouvez le lire.

<!-- only with: codex gemini -->
### Ce que change la configuration dans Codex et Gemini

Elle installe le plugin d’Acta avec la commande de l’agent lui-même, et rien d’autre : elle ne modifie pas vos fichiers de réglages. Les fichiers du plugin sont dans [le dossier des données d’Acta](privacy.md#ce-qui-est-sur-cet-ordinateur).

Codex demande une fois si vous approuvez les hooks d’Acta : acceptez-les. Ce sont les hooks qui permettent à Acta de l’informer au démarrage, de voir quand il vous attend et de vérifier ses [commits](files-and-commits.md#les-commits-de-votre-agent) : sans eux, rien de cela ne marche, et un dossier réglé pour commiter tout seul n’est pas vérifié. Si vous avez refusé, tapez `/hooks` dans Codex et approuvez ceux d’Acta.

### Revenir en arrière

Choisissez « Retirer de votre agent » dans Paramètres › Votre agent. Vos projets restent dans Acta. La même chose se fait [depuis un terminal](command-line.md#configurer-votre-agent).

<!-- only with: claude -->
## Mises à jour de Claude Code

Acta met aussi Claude Code à jour à chaque lancement, en arrière-plan. Une session ouverte garde sa version jusqu’à ce que vous la redémarriez. Si vous avez installé Claude Code avec winget ou Homebrew, Acta attend qu’aucune session ne soit ouverte. Pour choisir vous-même le moment, désactivez « Mettre à jour Claude Code au lancement d’Acta » dans Paramètres › Claude Code. Acta n’y touche pas non plus quand `DISABLE_AUTOUPDATER` est défini dans les réglages de Claude Code.

Une conversation qui se poursuit passe à la version actuelle de son modèle : celle qui tournait sur un ancien Opus continue avec le dernier. Pour rester sur une version, nommez-la dans la session avec `/model`, par exemple `/model claude-opus-5-5`. Claude Code l’utilise alors aussi pour les nouvelles conversations, jusqu’à ce que vous en choisissiez une autre.

<!-- only with: codex gemini -->
## Claude Code, Codex et Gemini

Un seul agent suffit. Choisissez-le au premier lancement, ou plus tard dans Paramètres › Votre agent › Autres agents. Acta ne montre pas ceux que vous n’avez pas choisis. Pour en changer, ajoutez l’autre, puis choisissez « Désactiver » à côté du premier : ses sessions se ferment, le plugin d’Acta en est retiré, et ce qu’il a écrit reste.

Ce qui diffère de l’un à l’autre :

| | Claude Code | Codex | Gemini |
|---|---|---|---|
| Commandes | `/acta:triage` | `$acta:triage` | Avec des mots |
| Acta voit quand il vous attend | Oui | Oui, une fois ses hooks approuvés | Non, il apparaît au travail |
| Forfait dans la barre d’état | Oui | Oui | Non |
| Chat | Dans Acta | Dans Acta | Dans votre navigateur |
| [Règles de commit](files-and-commits.md#les-commits-de-votre-agent) | Oui | Oui, une fois ses hooks approuvés | Oui |

Avec plusieurs agents activés :

- « Démarre par défaut » choisit celui que lancent les boutons. Le `+` du terminal lance n’importe lequel.
- Ils partagent tout dans Acta. Lancez-en un autre sur le même sujet, et il reçoit en résumé ce que le premier a écrit.

### Faire relire des changements par Codex

Quand Codex est activé, seul ou non, Outils › Relire avec Codex les changements non commités lui fait lire ce qui n’est pas encore commité dans le dossier de la page. Il dit ce qu’il a trouvé dans le terminal, et ne change rien.
