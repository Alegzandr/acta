# Notes et boîte de réception

Une note, c’est tout ce que vous voulez vous sortir de la tête : une idée, un bug, ce qu’un client a dit. Vous écrivez des notes, et votre agent en fait des sujets, des entrées et des réponses. Vous n’avez jamais à décider où va une idée avant de l’écrire.

## Saisir une note

1. Choisissez « Saisir une note » en haut de la barre latérale gauche, ou appuyez sur `Mod+N` n’importe où dans Acta.
2. Écrivez.
3. Enregistrez avec « Ajouter », ou `Mod+Enter`. Vous revenez là où vous étiez.

La note va dans la boîte de réception **du projet où vous êtes**. La fenêtre affiche son nom : cliquez dessus pour en choisir un autre. `Esc` ferme la fenêtre et garde votre brouillon pour la prochaine fois.

Dans un terminal, appuyez sur `Mod+Shift+K` et choisissez « Saisir une note » : sous Windows et Linux, `Mod+N` y appartient au shell.

Pour un e-mail ou un message Teams, collez son texte dans une note. Votre agent lit le texte, les PDF et les images joints à une note, pas les fichiers `.msg` d’Outlook.

## La boîte de réception

Chaque projet a sa boîte de réception, dans la barre latérale gauche. `Mod+I` ouvre celle du projet en cours. Les notes à classer sont sous « À traiter », les autres sous « Classées ».

### Classer avec votre agent

Choisissez « Classer avec votre agent ». Il lit les notes à traiter, regroupe celles qui parlent de la même chose et montre son plan dans le terminal. Pour chaque groupe, il propose :

- un nouveau sujet, ou un nouvel epic ;
- une entrée sur un sujet qui existe ;
- la réponse à une question ;
- rien, pour un doublon.

Répondez dans le terminal, avec vos mots : « oui », ou « mets la deuxième dans le sujet de l’export ». Rien n’est écrit sans votre accord.

### Classer à la main

Sélectionnez une note. À côté, choisissez où elle va :

- un nouveau sujet ou un nouvel epic : la première ligne de la note en devient le titre ;
- une entrée sur un sujet qui existe ;
- une question que vous posez à quelqu’un, ou la réponse à une question.

Tapez quelques lettres dans « Classer… » pour trouver un sujet. Dans une fenêtre étroite, les mêmes choix sont derrière les boutons de la note.

### Changer d’avis

Une note classée renvoie vers l’endroit où elle est allée, et dit qui l’a classée. Vous pouvez la remettre à traiter à tout moment. `Mod+Z` marche aussi.

## Ce qu’une note peut contenir

- **Du texte mis en forme.** Tapez du Markdown, ou utilisez le menu du clic droit. `Mod+B` met en gras, `Mod+I` en italique, `Mod+Shift+8` fait une liste.
- **Le menu `/`.** Tapez `/` en début de ligne ou après un espace, puis choisissez un titre, une liste, une citation, un bloc de code, un tableau ou un séparateur.
- **Des tâches.** Cliquez sur la case d’une tâche pour la cocher, sans ouvrir l’éditeur.
- **Des fichiers.** Collez-les, déposez-les, ou appuyez sur `Mod+Shift+A`. Une capture d’écran copiée se colle comme une image. Un fichier peut peser jusqu’à 25 Mo, et une note contient jusqu’à 20 fichiers.
- **Votre voix.** Choisissez le micro, ou appuyez sur `Mod+Shift+Space`. Voir [Dictée](transcripts-and-voice.md#dictée).
- **Une personne à qui rapporter.** Appuyez sur `Tab` après le texte. Le sujet créé à partir de la note garde cette personne.

## Travailler avec les fichiers joints

Cliquez sur un fichier pour le voir. Son menu permet aussi de l’enregistrer, ou de l’ouvrir dans une autre application.

Pendant qu’un fichier est ouvert dans une autre application, Acta en garde une copie déchiffrée sur votre disque, et reprend vos modifications à chaque enregistrement. La copie est supprimée quand vous choisissez Terminé dans Acta, ou quand vous quittez Acta. Sous Windows, elle l’est aussi dès que l’autre application a fermé le fichier. Si Acta s’arrête de façon imprévue, la copie est traitée au lancement suivant.

- Pour revoir ce que le fichier était avant, utilisez Ouvrir une version antérieure dans son menu. Elle s’ouvre dans une copie en lecture seule.
- Une copie dont les modifications n’ont pas pu être reprises est gardée, pour que vous ne perdiez rien. La barre d’état l’affiche.
- Acta n’ouvre pas les fichiers qui s’exécuteraient comme des programmes.

Votre agent peut lire les fichiers d’une note ou d’une entrée. Il ne peut pas en ajouter, en déplacer ni en retirer.
