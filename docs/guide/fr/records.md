# Projets, epics et sujets

Acta a trois niveaux. Un **projet** est un dossier sur lequel vous travaillez. Un **sujet** est un travail qui a un début et une fin : une fonctionnalité, un bug, une étude. Un **epic** regroupe les sujets d’un domaine plus large. Les epics sont facultatifs : un sujet peut se trouver directement dans son projet.

Chaque epic et chaque sujet a un identifiant court, comme `E-2` ou `T-42`. Vous et Claude Code pouvez l’utiliser pour le désigner.

## L’arborescence

La barre latérale gauche montre vos projets, avec leurs epics et leurs sujets. Chaque projet a aussi sa boîte de réception et ses connaissances.

- Cliquez sur une ligne pour l’ouvrir. `Mod+Enter` l’ouvre dans un nouvel onglet.
- `Up` et `Down` déplacent le curseur, `Left` et `Right` replient et déplient. `Space` affiche la page et garde le clavier dans l’arborescence.
- Tapez les premières lettres d’un titre pour y aller. Quelques lettres sont plutôt des raccourcis : `S`, `P`, `M`, `D`, `E`, `J` et `K`.
- Faites glisser une ligne pour changer l’ordre, ou déposez un sujet sur un epic pour l’y déplacer. `Alt+Up` et `Alt+Down` changent l’ordre au clavier.
- Un clic droit sur une ligne, ou `Shift+F10`, ouvre son menu.

Les sujets terminés et abandonnés sont repliés sous une ligne comme « 12 clos ».

Un petit point sur une ligne signifie que Claude Code y a modifié quelque chose depuis votre dernier passage.

## Créer, renommer, supprimer

- Nouveau sujet : `Mod+T`. Il va dans l’epic en cours.
- Nouvel epic et nouveau projet : le menu Fichier.
- Renommer : `F2`.
- Supprimer : `Delete` dans l’arborescence, ou Édition › Supprimer.

Aucune confirmation n’est demandée, car vous pouvez revenir en arrière : `Mod+Z` annule la dernière action, et ce qui est supprimé reste 30 jours dans la corbeille, avant d’être supprimé définitivement. Voir [La corbeille](data.md#la-corbeille).

## Statut

| Statut | Sens |
|---|---|
| Brouillon | Noté, pas encore réfléchi |
| Prévu | Prêt à commencer |
| En cours | On y travaille |
| Bloqué | N’avance pas tant que quelque chose ne change pas |
| Terminé | Fini |
| Abandonné | Ne se fera pas |

Sur un sujet, appuyez sur `S`, puis sur un chiffre de `1` à `6`. Claude Code change aussi le statut quand le travail évolue.

## Priorité

Quand des sujets comptent plus que d’autres, donnez-leur une priorité : **Critique**, **Haute**, **Moyenne** ou **Basse**. Elle peut aussi dire la gravité d’un constat. Sur un sujet, appuyez sur `P`, puis sur un chiffre de `1` à `4`, ou sur `5` pour n’en mettre aucune.

Le sujet l’affiche sous son titre, dans le tableau du projet et dans « Ma semaine ». Cliquez sur « Priorité » en haut du tableau pour voir d’abord les sujets les plus pressants. Claude Code la voit aussi, et la change quand vous le demandez.

## La page d’un sujet

- **État actuel** dit ce qui est vrai maintenant et ce qui vient ensuite, en quelques lignes. Claude Code le réécrit au fil du travail. C’est la première chose à lire quand vous revenez.
- **Description** dit de quoi parle le sujet.
- **Questions** : ce que vous attendez d’apprendre de quelqu’un. Voir [Questions et contacts](people.md).
- **Connaissances** : les documents et les mémoires qui s’appliquent ici. Voir [Connaissances](knowledge.md).
- **Journal** : ce qui s’est passé, avancement, décisions et discussions, du plus récent au plus ancien. Affichez seulement les décisions pour voir ce qui a été tranché, et pourquoi.

Vous pouvez corriger tout ce que Claude Code a écrit : modifier l’état ou une entrée, changer le type d’une entrée, ou la supprimer. Pour ajouter quelque chose vous-même, écrivez une note et classez-la dans le sujet. Voir [Les notes et la boîte de réception](notes.md).

## Liens

La page d’un projet garde les adresses où vous allez toute la journée : les environnements d’un client, ses tableaux, ses fichiers. Elles sont sous le titre, et un clic ouvre le lien dans votre navigateur.

- En ajouter un : « Lien » sous le titre, le `+` après les liens, ou Page › Ajouter un lien…. Sans nom, un lien prend celui de son site.
- Survolez un lien pour lire son adresse. Un clic droit, ou `Shift+F10`, permet de copier l’adresse, de le modifier, de le déplacer ou de le supprimer. `F2` et `Delete` marchent aussi.
- Depuis n’importe quelle page, `Mod+K` et les premières lettres de son nom l’ouvrent. Ajoutez les premières lettres du projet quand plusieurs liens ont le même nom.

Seules les adresses web (`http` et `https`) sont acceptées, sans mot de passe dedans : gardez les mots de passe dans les [accès](vault.md). Claude Code peut lire les liens d’un projet, pas les changer. Ils sont dans les sauvegardes du projet, pas dans ce que vous transmettez à un collègue.

## Échéances

Un projet, un epic ou un sujet peut avoir une échéance. Appuyez sur `D`, ou utilisez Page › Définir l’échéance…. Vous pouvez taper la date :

- `ven.`, `demain`, `semaine prochaine`
- `dans 3 j`
- `15/12` ou `2026-12-15`

Les échéances proches ou dépassées se voient dans l’arborescence et dans le tableau du projet.

## Ma semaine

« Ma semaine », en bas de la barre latérale, réunit tous vos projets en une seule liste :

- ce qui est en retard ;
- ce qui arrive dans les 7 jours ;
- les autres réponses que vous attendez.

Les projets, les epics et les sujets y sont à leur échéance, les questions à la date de réponse attendue. Cliquez sur une ligne pour l’ouvrir, ou sur une question pour la modifier. Un clic droit donne le reste : changer le statut ou la date, marquer une question comme répondue.

## À rapporter à

Quand vous devez rendre compte à quelqu’un d’un sujet ou d’un epic, indiquez la personne avec Page › Définir « À rapporter à »…, ou appuyez sur `R`. Une fois le travail terminé, la page vous rappelle que ce n’est pas encore rapporté. Quand c’est fait, utilisez Page › Marquer comme rapporté.

## La vue d’ensemble

La page d’un projet ou d’un epic s’ouvre sur sa vue d’ensemble. Elle ne montre que ce qui a besoin de vous :

- les sujets bloqués et en retard ;
- les sujets en cours sans activité depuis 7 jours ;
- les questions dont la date de réponse est passée ;
- les notes qui attendent depuis une semaine ;
- ce qui a été terminé, décidé et créé ces 7 derniers jours.

Chaque ligne est un lien qui filtre le tableau des sujets, plus bas. Quand il n’y a rien à faire, vous lisez « Rien ne demande votre attention. »

## Retrouver quelque chose

`Mod+K` cherche partout : sujets, epics, documents, texte des notes et des entrées. `Mod+P` ne cherche que les sujets.
