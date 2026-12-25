# Les notes et la boîte de réception

Une note, c’est tout ce que vous voulez vous sortir de la tête : une idée, un bug, ce qu’un client a dit. Vous écrivez des notes ; Claude Code en fait des sujets, des entrées et des réponses. Vous n’avez jamais à décider où va une idée avant de l’écrire.

## Saisir une note

Appuyez sur `Mod+N` n’importe où dans Acta. Écrivez, puis `Mod+Enter` pour enregistrer. La note va dans la boîte de réception du projet en cours, et vous revenez là où vous étiez.

`Esc` ferme la fenêtre et garde votre brouillon pour la prochaine fois.

Dans un terminal, sous Windows et Linux, `Mod+N` appartient au shell. Appuyez sur `Mod+Shift+K` et choisissez « Saisir une note ».

## Ce qu’une note peut contenir

- **Du texte mis en forme.** Tapez du Markdown, ou utilisez les raccourcis : `Mod+B` pour le gras, `Mod+I` pour l’italique, `Mod+Shift+8` pour une liste. Le menu du clic droit contient les autres.
- **Le menu `/`.** Tapez `/` en début de ligne ou après un espace, puis choisissez un titre, une liste, une citation, un bloc de code, un tableau ou un séparateur.
- **Des tâches.** Cliquez sur la case d’une tâche pour la cocher, sans ouvrir l’éditeur. `Mod+Z` annule.
- **Des fichiers.** Collez-les, déposez-les, ou appuyez sur `Mod+Shift+A`. Une capture d’écran copiée se colle comme une image. Un fichier peut peser jusqu’à 25 Mo, et une note contient jusqu’à 20 fichiers.
- **Votre voix.** Appuyez sur `Mod+Shift+Space` pour dicter. Voir [Dictée](transcripts-and-voice.md#dictée).
- **Une personne à qui rapporter.** Appuyez sur `Tab` après le texte. Le sujet créé à partir de la note garde cette personne.

## La boîte de réception

`Mod+I` ouvre la boîte de réception du projet. Les notes à classer sont sous « À traiter », les autres sous « Classées ».

### Classer avec Claude Code

Choisissez « Classer avec Claude Code ». Claude Code lit les notes à traiter, regroupe celles qui parlent de la même chose et montre son plan dans le terminal. Pour chaque groupe, il propose :

- un nouveau sujet, ou un nouvel epic ;
- une entrée sur un sujet qui existe ;
- la réponse à une question ;
- rien, pour un doublon.

Répondez dans le terminal : dites oui, ou dites ce qu’il faut changer. Rien n’est écrit sans votre accord.

### Classer à la main

Chaque note a deux actions :

- **Créer un sujet** fait un sujet de la note, en un clic. La première ligne devient le titre. Vous restez dans la boîte de réception : choisissez Ouvrir dans le message pour aller au sujet.
- **Classer…** vous laisse choisir où elle va : un nouveau sujet ou epic, une entrée sur un sujet, ou une question.

### Changer d’avis

Une note classée renvoie vers l’endroit où elle est allée, et dit qui l’a classée. Vous pouvez la remettre à traiter à tout moment. `Mod+Z` marche aussi.

## Travailler avec les fichiers joints

Cliquez sur un fichier pour le voir. Son menu permet aussi de l’enregistrer, ou de l’ouvrir dans une autre application.

Pendant qu’un fichier est ouvert dans une autre application, Acta en garde une copie déchiffrée sur votre disque. Vos modifications sont reprises dans Acta à chaque enregistrement. La copie est supprimée quand vous choisissez Terminé dans Acta, ou quand vous quittez Acta. Sous Windows, elle l’est aussi dès qu’Acta voit que l’autre application a fermé le fichier. Si Acta s’arrête de façon imprévue, la copie est traitée au lancement suivant.

Chaque enregistrement depuis une autre application garde ce que le fichier était avant. Pour le revoir, utilisez Ouvrir une version antérieure dans le menu du fichier. Elle s’ouvre dans une copie en lecture seule.

Une copie dont les modifications n’ont pas pu être reprises est gardée, pour que vous ne perdiez rien. La barre d’état l’affiche. Acta n’ouvre pas les fichiers qui s’exécuteraient comme des programmes.

Claude Code peut lire les fichiers d’une note ou d’une entrée. Il ne peut pas en ajouter, en déplacer ni en retirer.
