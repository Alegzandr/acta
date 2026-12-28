# Connaissances

Les connaissances sont ce que vous et votre agent ne devriez pas avoir à apprendre deux fois. L’agent les lit pendant son travail, et en écrit la plus grande partie. Vous les vérifiez et vous les corrigez.

## Documents et mémoires

- Un **document** est un texte à relire : une spécification, une architecture, le résultat d’une étude.
- Une **mémoire** est un seul fait, en quelques lignes : une convention, un piège, une préférence.

Pour faire retenir quelque chose, dites-le à votre agent : « retiens que le serveur de test redémarre à minuit ». Ou écrivez-le dans une note, et classez la note avec lui.

Pour ajouter un document que vous avez déjà, utilisez Fichier › Nouveau document depuis un fichier…. Le fichier est un `.md` ou un `.txt` : vérifiez le texte, dites en une ligne ce que c’est, et enregistrez. Pour un fichier Word ou PDF, mettez-le dans le dossier du projet et demandez à votre agent d’en faire un document.

## Niveaux

Chaque document et chaque mémoire appartient à un projet, un epic ou un sujet. Il s’applique à tout ce qui se trouve dessous : une mémoire du projet est connue dans tous ses sujets, une mémoire de sujet y reste.

Si quelque chose est rangé trop bas, remontez-le avec « Déplacer vers… », dans son menu.

## Lire et chercher

- « Connaissances », sous le projet dans la barre latérale gauche, ou `Mod+L`, ouvre les connaissances du projet. Filtrez-les par niveau, nature ou auteur, ou cherchez dans le texte.
- `Mod+D` ouvre un document ou une mémoire par son titre.
- Page › Enregistrer comme fichier… en fait une copie. Ce fichier n’est pas chiffré.

## Modifier

Ouvrez un document et choisissez « Modifier ». `Mod+Enter` enregistre, `Esc` quitte l’éditeur. `Mod+Shift+M` passe du texte mis en forme à la source Markdown, et inversement.

Si votre agent a changé une autre section pendant que vous écriviez, les deux modifications sont gardées.

## Historique

Chaque modification garde la version d’avant. « Historique », en haut de la page, montre les versions, avec l’auteur de chacune et ce qui a changé. Vous pouvez en rétablir une ancienne.

## Ce qui est à vérifier

Une mémoire peut devenir fausse. Acta signale celles à vérifier, et dit pourquoi :

- un fichier sur lequel elle s’appuie a changé ou n’existe plus ;
- sa branche a été fusionnée ou n’existe plus ;
- son sujet est terminé ;
- personne ne l’a vérifiée depuis 90 jours ;
- elle contredit peut-être une autre mémoire, ou la répète.

Sur la page des connaissances, Page › Revoir les mémoires écrites par votre agent montre ce qu’il a écrit. Ouvrez n’importe quelle mémoire, signalée ou non. Ces actions sont sur sa page :

| Action | Quand |
|---|---|
| Marquer comme toujours valable | Vous avez vérifié, et elle tient. Touche : `V`. |
| Modifier | Elle est presque juste. |
| Marquer comme obsolète | Elle n’est plus vraie, ou ne l’a jamais été. Votre agent cesse de s’en servir. |
| Fusionner dans… | Une autre mémoire dit la même chose. |

Une mémoire obsolète est conservée, à l’écart. « Rétablir » la remet en service.

Une session déjà ouverte peut encore avoir l’ancien fait dans sa conversation : dites-le-lui, ou ouvrez une nouvelle conversation avec le `+` du terminal. Redémarrer la première session de la page garde sa conversation.

Votre agent suit les mêmes signalements : pour lui, une mémoire à vérifier est une piste, pas un fait.
