# Sauvegardes, import, transmission et réinitialisation

Vos données ne sont que sur cet ordinateur. Faites une sauvegarde de temps en temps : c’est votre copie si l’ordinateur est perdu ou en panne.

## Sauvegarder

1. Utilisez Fichier › Sauvegarder….
2. Choisissez tout, ou seulement ce projet.
3. Choisissez une phrase secrète d’au moins 8 caractères. Quelques mots sans rapport entre eux font une bonne phrase.
4. Choisissez où enregistrer le fichier.

Le fichier se termine par `.acta-backup` et il est chiffré avec votre phrase secrète. Gardez-la en lieu sûr : Acta ne peut pas la retrouver.

La sauvegarde contient vos projets, notes, connaissances, questions, contacts, transcriptions, accès et la corbeille. Vous pouvez laisser de côté les fichiers joints pour l’alléger.

Vous ne dépendez pas d’Acta pour la lire : tout outil compatible avec le format [age](https://age-encryption.org) ouvre le fichier avec votre phrase secrète.

## Importer

Utilisez Fichier › Importer…, choisissez le fichier et tapez sa phrase secrète. Avant d’écrire quoi que ce soit, Acta montre combien d’éléments seront créés, mis à jour ou ignorés.

Un import s’ajoute à ce que vous avez. Il ne supprime jamais rien, et quand un élément existe des deux côtés, la version la plus récente est gardée.

Sur un autre ordinateur, les dossiers de travail sont souvent ailleurs. Utilisez « Localiser… » pour ceux qui n’ont pas été trouvés.

## Transmettre des sujets

Pour passer du travail à un collègue qui utilise Acta :

1. Utilisez Fichier › Transmettre des sujets….
2. Cochez les sujets ou les epics qu’il reprend.
3. Choisissez une phrase secrète et enregistrez le fichier.
4. Envoyez le fichier, et donnez la phrase secrète autrement : dites-la, par exemple.

Votre collègue ouvre le fichier avec Fichier › Importer…. C’est une copie : rien ne change de votre côté. Les accès, les dossiers de travail, les liens du projet, les transcriptions rattachées à tout le projet et la corbeille sont laissés de côté.

Avant d’écrire quoi que ce soit, l’import montre ce qu’il va faire. « Dans » place les sujets dans leur projet d’origine, ou dans un projet que votre collègue a déjà. « Afficher ce qui change » liste chaque sujet et chaque epic, avec ce qu’il gagne.

Vous pouvez transmettre de nouveau les mêmes sujets plus tard : la copie de votre collègue est mise à jour là où elle se trouve, même s’il l’a déplacée.

## Exporter pour le client

Pour dire à un client où en est un projet, sans lui donner Acta :

1. Ouvrez le projet, puis utilisez Fichier › Exporter pour le client….
2. Choisissez tout le projet ou les 7 derniers jours, et Word ou PDF.
3. Décochez ce que le client ne doit pas lire. La page à côté de la liste montre exactement ce que dira le fichier : relisez-la.
4. Enregistrez le fichier, et envoyez-le comme vous voulez.

Il contient l’état des sujets, les décisions, les questions en suspens et ce qui reste à faire. Décocher un sujet retire aussi ses décisions et ses questions. L’état actuel et les tâches d’un sujet sont décochés au départ, car Claude Code les écrit pour lui-même. Acta retient ce que vous avez laissé de côté pour la fois suivante. Pour les 7 derniers jours, les sujets qui ont bougé viennent en premier et les autres sujets ouverts ensuite.

Les numéros qu’Acta donne à vos éléments, comme `T-12` ou `R-1`, sont retirés des textes : un sujet présent dans le document y est nommé par son titre.

Les accès, les notes, l’avancement, les connaissances, les transcriptions, les liens et les fichiers n’y sont jamais. Le fichier n’est pas chiffré : quiconque l’a peut le lire.

## Instantanés

Acta enregistre de lui-même un instantané de sa base de données, une fois par jour d’utilisation, et avant chaque import, restauration et mise à jour de la base. Il garde les 7 derniers jours, puis un par semaine pendant 4 semaines.

Pour revenir en arrière, utilisez Fichier › Restaurer depuis un instantané…. Acta enregistre d’abord l’état présent, puis redémarre. Vous pouvez donc aussi revenir sur ce choix.

Les instantanés vous protègent d’une erreur, pas d’un disque en panne : ils sont sur le même ordinateur.

## La corbeille

Ce qui est supprimé reste 30 jours dans la corbeille. Ensuite, Acta le supprime définitivement. Utilisez Aller › Aller à la corbeille pour la voir : chaque ligne indique les jours restants.

Certaines choses restent plus longtemps : un contact encore cité quelque part, un projet qui contient un élément supprimé plus tard, ou ce qui arrivait à échéance pendant que vous n’utilisiez pas Acta depuis quelques jours.

- `R` restaure la sélection. `Space` ajoute une ligne à la sélection.
- « Supprimer définitivement… » et « Vider la corbeille… » ne peuvent pas être annulés.

Les instantanés pris avant contiennent encore ce qui a été supprimé définitivement, jusqu’à ce que de plus récents les remplacent. Cela prend environ cinq semaines d’utilisation pour les instantanés quotidiens et hebdomadaires. Un instantané pris avant un import, une restauration ou une mise à jour reste jusqu’à ce que de plus récents du même type le remplacent.

### En fin de mission

Pour ne rien garder d’un client dans Acta, supprimez le projet, puis, dans la corbeille, utilisez « Supprimer définitivement… » et cochez « Supprimer aussi les instantanés ». Acta prend d’abord un nouvel instantané de tout ce qui reste, le vérifie, puis supprime les autres. Vos autres projets gardent celui-là, mais aucun ne peut plus revenir à un jour antérieur.

Le projet est déjà supprimé définitivement ? Utilisez Paramètres › Données › « Supprimer les instantanés… ».

Acta n’a pas accès aux sauvegardes que vous avez enregistrées en fichiers, ni à ce que vous avez envoyé : supprimez-les vous-même.

## Réinitialiser Acta

Paramètres › Données › « Réinitialiser Acta… » efface tout : projets, notes, accès et instantanés. C’est irréversible.

Ce qui reste : vos réglages et votre disposition, le plugin d’Acta pour Claude Code, et le journal technique. Les modèles vocaux et les connexions du chat et du navigateur de l’agent restent aussi, sauf si vous cochez leurs cases. Vos propres fichiers et vos sauvegardes ne sont pas touchés.

Sauvegardez d’abord : la fenêtre vous le propose.

## En ligne de commande

```sh
acta export mon-travail.acta-backup
acta import mon-travail.acta-backup --dry-run
acta snapshot list
```

La phrase secrète est demandée, et jamais affichée. `--dry-run` dit ce qu’un import changerait, sans rien écrire.

## Si Acta ne peut pas ouvrir sa base de données

La base de données ne se lit qu’avec sa clé. Si la clé manque, par exemple après une réinstallation du système, Acta le dit et ne touche pas au fichier. Importez une sauvegarde pour retrouver votre travail, ou repartez de zéro : l’ancien fichier est gardé.
