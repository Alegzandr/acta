# Projets, epics et sujets

Un **projet** est ce sur quoi vous travaillez : un client, un produit, une étude. Un **sujet** est un travail qui a un début et une fin. Un **epic** regroupe les sujets d’un domaine plus large. Les epics sont facultatifs : un sujet peut se trouver directement dans son projet.

Chaque epic et chaque sujet a un identifiant court, comme `E-2` ou `T-42`. Vous et votre agent pouvez l’utiliser pour le désigner.

## La page d’un sujet

- **État actuel** dit ce qui est vrai maintenant et ce qui vient ensuite, en quelques lignes. Votre agent le réécrit au fil du travail. C’est la première chose à lire quand vous revenez.
- **Description** dit de quoi parle le sujet.
- **Questions** : ce que vous attendez d’apprendre de quelqu’un. Voir [Questions et contacts](people.md).
- **Connaissances** : les documents et les mémoires qui s’appliquent ici. Voir [Connaissances](knowledge.md).
- **Journal** : ce qui s’est passé, du plus récent au plus ancien. Chaque ligne est une **entrée** : un avancement, une décision ou une discussion. Affichez seulement les décisions pour voir ce qui a été tranché, et pourquoi.

Vous pouvez corriger tout ce que votre agent a écrit. Un clic droit sur une entrée permet de la modifier, de changer son type ou de la supprimer. Le crayon de l’état actuel et de la description permet de les réécrire. Pour ajouter quelque chose vous-même, écrivez une note et [classez-la dans le sujet](notes.md#classer-à-la-main).

## Créer, renommer, supprimer

- Nouveau sujet : Fichier › Nouveau sujet, ou `Mod+T`. Il va dans l’epic en cours.
- Nouvel epic et nouveau projet : le menu Fichier.
- Renommer : `F2`.
- Supprimer : Édition › Supprimer, ou `Delete` dans la barre latérale gauche.

Aucune confirmation n’est demandée, car vous pouvez revenir en arrière : `Mod+Z` annule la dernière action, et ce qui est supprimé reste 30 jours dans [la corbeille](data.md#la-corbeille).

## Statut

| Statut | Sens |
|---|---|
| Brouillon | Noté, pas encore réfléchi |
| Prévu | Prêt à commencer |
| En cours | On y travaille |
| Bloqué | N’avance pas tant que quelque chose ne change pas |
| Terminé | Fini |
| Abandonné | Ne se fera pas |

Cliquez sur le statut sous le titre d’un sujet, ou appuyez sur `S`, puis sur un chiffre de `1` à `6`. Votre agent change aussi le statut quand le travail évolue.

## Priorité

Quand des sujets comptent plus que d’autres, donnez-leur une priorité : **Critique**, **Haute**, **Moyenne** ou **Basse**. Elle peut aussi dire la gravité d’un constat. Utilisez Page › Définir la priorité et choisissez-en une, ou appuyez sur `P`, puis sur un chiffre de `1` à `4`, ou sur `5` pour n’en mettre aucune.

Cliquez sur « Priorité » en haut du tableau d’un projet pour voir d’abord les sujets les plus pressants. Votre agent voit aussi la priorité, et la change quand vous le demandez.

## Échéances

Utilisez Page › Définir l’échéance…, ou appuyez sur `D`, sur un projet, un epic ou un sujet. C’est sa date limite : choisissez le jour dans le calendrier, ou tapez-le :

- `ven.`, `demain`, `semaine prochaine`
- `dans 3 j`
- `15/12` ou `2026-12-15`

Les échéances proches ou dépassées se voient dans la barre latérale gauche et dans le tableau du projet.

## Ma semaine

« Ma semaine », en bas de la barre latérale gauche, réunit tous vos projets en une seule liste : ce qui est en retard, questions sans réponse comprises, ce qui arrive dans les 7 jours, et les autres réponses que vous attendez.

Cliquez sur une ligne pour l’ouvrir, ou sur une question pour la modifier. Un clic droit donne le reste : changer le statut ou la date, marquer une question comme répondue.

## La vue d’ensemble

La page d’un projet ou d’un epic s’ouvre sur sa vue d’ensemble. Elle ne montre que ce qui a besoin de vous :

- les sujets bloqués et en retard ;
- les sujets en cours sans activité depuis 7 jours ;
- les questions dont la date de réponse est passée ;
- les notes qui attendent depuis une semaine ;
- ce qui a été terminé, décidé et créé ces 7 derniers jours.

De retour après quelques semaines ? Lisez ici ce qui est bloqué et en retard, puis l’état actuel de chaque sujet en cours. Chaque ligne de la vue d’ensemble est un lien qui filtre le tableau des sujets, plus bas. Quand il n’y a rien à faire, vous lisez « Rien ne demande votre attention. »

## Retrouver quelque chose

`Mod+K`, ou le champ de recherche de la barre de titre, cherche partout : sujets, epics, documents, texte des notes et des entrées. `Mod+P` ne cherche que les sujets.

## L’arborescence

La barre latérale gauche montre vos projets en arborescence, avec leurs epics et leurs sujets. Chaque projet a aussi sa boîte de réception et ses connaissances.

- Cliquez sur une ligne pour l’ouvrir. Un clic droit, ou `Shift+F10`, ouvre son menu.
- Faites glisser une ligne pour changer l’ordre, ou déposez un sujet sur un epic pour l’y déplacer.
- Les sujets terminés et abandonnés sont repliés sous une ligne comme « 12 clos ».
- Un petit point sur une ligne signifie que votre agent y a modifié quelque chose depuis votre dernier passage.

Au clavier :

- `Up` et `Down` déplacent le curseur, `Left` et `Right` replient et déplient, `Alt+Up` et `Alt+Down` changent l’ordre.
- `Space` affiche la page et garde le clavier dans l’arborescence. `Mod+Enter` l’ouvre dans un nouvel onglet.
- Tapez les premières lettres d’un titre pour y aller. Quelques lettres sont plutôt des raccourcis : `S`, `P`, `M`, `D`, `E`, `J` et `K`.

## Liens

La page d’un projet garde les adresses où vous allez toute la journée : les environnements d’un client, ses tableaux, ses fichiers. Elles sont sous le titre, et un clic ouvre le lien dans votre navigateur.

- Pour en ajouter un : « Lien » sous le titre, le `+` après les liens, ou Page › Ajouter un lien…. Sans nom, un lien prend celui de son site.
- Survolez un lien pour lire son adresse. Un clic droit permet de copier l’adresse, de le modifier, de le déplacer ou de le supprimer.
- Depuis n’importe quelle page, `Mod+K` et les premières lettres de son nom l’ouvrent.

Seules les adresses web sont acceptées, sans mot de passe dedans : gardez les mots de passe dans les [accès](vault.md). Votre agent peut lire les liens d’un projet, pas les changer.

## À rapporter à

Quand vous devez rendre compte à quelqu’un d’un sujet ou d’un epic, indiquez la personne avec Page › Définir « À rapporter à »…, ou appuyez sur `R`. Une fois le travail terminé, la page vous rappelle que ce n’est pas encore rapporté. Quand c’est fait, utilisez Page › Marquer comme rapporté.
