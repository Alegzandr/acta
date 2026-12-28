# Sauvegardes et transmission

Vos données ne sont que sur cet ordinateur. Faites une sauvegarde de temps en temps : c’est votre copie si l’ordinateur est perdu ou en panne.

## Quel fichier pour quoi

| Vous voulez | Utilisez |
|---|---|
| Garder une copie, si l’ordinateur tombe en panne | [Sauvegarder](#sauvegarder) |
| Changer d’ordinateur | [Changer d’ordinateur](#changer-dordinateur) |
| Passer des sujets à un collègue qui a Acta | [Transmettre des sujets](#transmettre-des-sujets) |
| Dire à un client où en sont les choses | [Exporter pour le client](clients.md#exporter-pour-le-client) |
| Retrouver ce que vous avez supprimé, jusqu’à 30 jours après | [La corbeille](#la-corbeille) |
| Remettre **tout** comme c’était un jour antérieur | [Instantanés](#instantanés) |

## Sauvegarder

1. Si vous utilisez les accès, déverrouillez-les d’abord, avec Outils › Déverrouiller les accès : la phrase secrète de la sauvegarde suffit alors pour tout ouvrir sur un autre ordinateur.
2. Utilisez Fichier › Sauvegarder…, et choisissez tout ou seulement ce projet.
3. Choisissez une phrase secrète d’au moins 8 caractères. Quelques mots sans rapport entre eux font une bonne phrase.
4. Enregistrez le fichier sur un autre disque ou dans votre stockage en ligne : une copie sur le même ordinateur ne protège pas de grand-chose. La phrase secrète est alors sa seule protection, accès compris : choisissez-la longue. Pour un collègue, n’envoyez pas une sauvegarde, qui contient tout : [transmettez des sujets](#transmettre-des-sujets).

Le fichier se termine par `.acta-backup` et il est chiffré avec votre phrase secrète. Gardez-la en lieu sûr : Acta ne peut pas la retrouver.

**À quel rythme ?** Acta ne le fait pas pour vous. Une fois par semaine convient à la plupart des gens. Vous pouvez [le faire à heure fixe](command-line.md#sauvegarder-à-heure-fixe).

| Dans la sauvegarde | Pas dedans |
|---|---|
| Projets, epics, sujets et leurs journaux | Vos réglages et votre disposition |
| Notes, questions, contacts, liens | Les messages à envoyer |
| Connaissances, transcriptions, fichiers joints | Les conversations de votre agent |
| Les accès, toujours scellés | Les connexions du chat et du navigateur, les extensions |
| La corbeille | Les modèles de dictée, les instantanés |
| | **Vos dossiers de travail**, ceux de `acta-projects` compris : copiez-les vous-même |

Vous pouvez laisser de côté les fichiers joints pour l’alléger. Vous ne dépendez pas d’Acta pour la lire : tout outil compatible avec le format [age](https://age-encryption.org) ouvre le fichier avec votre phrase secrète.

## Importer

Utilisez Fichier › Importer…, choisissez le fichier et tapez sa phrase secrète. Avant d’écrire quoi que ce soit, Acta montre combien d’éléments seront créés, mis à jour ou ignorés.

Un import s’ajoute à ce que vous avez. Il ne supprime jamais rien, et quand un élément existe des deux côtés, la version la plus récente est gardée. Acta prend un instantané juste avant, au cas où vous voudriez revenir en arrière.

Les mots de passe ont leur propre import, [depuis un autre gestionnaire](vault.md#depuis-un-autre-gestionnaire-de-mots-de-passe).

## Changer d’ordinateur

La marche à suivre est la même de Windows vers un Mac, ou vers Linux.

Sur l’ancien ordinateur :

1. Déverrouillez les accès, si vous en avez.
2. Utilisez Fichier › Sauvegarder… et choisissez tout.
3. Copiez le fichier sur le nouvel ordinateur.

Sur le nouveau :

1. [Installez Acta](getting-started.md#installer), préparez votre agent et connectez-vous-y.
2. Sur le premier écran, choisissez « Importer une sauvegarde… », ou utilisez Fichier › Importer…. Choisissez le fichier et tapez sa phrase secrète. Si vous avez des accès, Acta demande comment ils s’ouvriront ici : Windows Hello, ou un mot de passe principal sous macOS et Linux. Gardez votre clé de récupération, sauf si Acta vous en montre une nouvelle.
3. Copiez vous-même vos dossiers de travail, ceux de `acta-projects` compris, ou clonez-les à nouveau. Acta dit lesquels il n’a pas trouvés : choisissez « Localiser… » et montrez-lui chacun.
4. Utilisez Outils › Configurer votre agent, comme au premier jour.
5. Réactivez l’autorisation de votre agent sur les accès qu’il utilise. Un import la désactive toujours.
6. Refaites vos réglages, les modes de commit de vos dossiers, les connexions du navigateur et ses extensions.

Vérifiez que tout est là avant d’effacer l’ancien ordinateur. Ensuite, ne travaillez que sur l’un des deux : Acta ne les synchronise pas.

## Transmettre des sujets

Pour passer du travail à un collègue qui utilise Acta :

1. Utilisez Fichier › Transmettre des sujets….
2. Cochez les sujets ou les epics à reprendre.
3. Choisissez une phrase secrète et enregistrez le fichier.
4. Envoyez le fichier, et donnez la phrase secrète autrement : dites-la, par exemple.

Votre collègue ouvre le fichier avec Fichier › Importer…. C’est une copie : rien ne change de votre côté.

| Dans le fichier | Laissé de côté |
|---|---|
| Le nom, la description et l’échéance du projet, et la description et l’état actuel des epics de ces sujets | |
| Les sujets, avec leur statut, leurs dates, leurs tâches et leur journal | Les accès |
| Leurs questions, et les notes qui y sont classées | Les dossiers de travail et les liens du projet |
| Leurs transcriptions et leurs fichiers joints | Les transcriptions rattachées à tout le projet |
| Les connaissances écrites sur eux, ou qui les citent | Vos autres sujets, et le reste des connaissances du projet |
| Les contacts qu’ils nomment, avec leurs détails | La corbeille, votre nom et votre fonction |

Un epic pris en entier apporte aussi ses propres notes, questions, connaissances et fichiers. Avant l’envoi, relisez les sujets avec leurs fichiers et leurs transcriptions, la description du projet, et ce que vous avez écrit sur ces contacts, comme le ton à prendre : votre collègue verra tout. S’il lui faut les règles du projet, déplacez d’abord ces documents ou ces mémoires vers l’epic. Pour récupérer ses changements, votre collègue vous transmet les sujets de la même façon. Si vous avez tous deux modifié le même texte, la version la plus récente remplace l’autre : convenez de qui travaille sur quoi.

Dans l’import, « Dans » place les sujets dans leur projet d’origine, ou dans un projet que votre collègue a déjà. Vous pouvez transmettre de nouveau les mêmes sujets plus tard : la copie de votre collègue est mise à jour là où elle se trouve, même après un déplacement.

## Instantanés

Acta enregistre de lui-même un instantané de sa base de données, une fois par jour d’utilisation, et avant chaque import, restauration et mise à jour de la base. Il garde les 7 derniers jours, puis un par semaine pendant 4 semaines.

Pour revenir en arrière, utilisez Fichier › Restaurer depuis un instantané…. Acta enregistre d’abord l’état présent, puis redémarre.

> [!WARNING]
> Un instantané remplace **tout**, dans tous vos projets : ce que vous avez fait depuis ce jour n’y est plus. Si vous n’avez perdu qu’une chose, regardez d’abord dans [la corbeille](#la-corbeille). Un seul sujet ne peut pas revenir en arrière : corrigez-le à la main. Pour revenir sur une restauration, restaurez l’instantané qu’Acta a pris juste avant.

Les instantanés vous protègent d’une erreur, pas d’un disque en panne : ils sont sur le même ordinateur.

## La corbeille

Ce qui est supprimé reste 30 jours dans la corbeille. Ensuite, Acta le supprime définitivement. La corbeille est en bas de la barre latérale gauche : chaque ligne indique les jours restants.

- Sélectionnez une ligne et choisissez « Restaurer », ou appuyez sur `R`. `Space` ajoute une ligne à la sélection. Un epic revient avec ses sujets.
- « Supprimer définitivement… » et « Vider la corbeille… » ne peuvent pas être annulés.

Certaines choses restent plus longtemps : un contact encore cité quelque part, un projet qui contient un élément supprimé plus tard, ou ce qui arrivait à échéance pendant que vous n’utilisiez pas Acta depuis quelques jours.

Les instantanés contiennent encore ce qui a été supprimé définitivement, pendant environ cinq semaines d’utilisation. Ceux pris avant un import, une restauration ou une mise à jour restent jusqu’à ce que de plus récents du même type les remplacent. Pour retirer tout de suite les données d’un client, voir [En fin de mission](clients.md#en-fin-de-mission).

## Réinitialiser Acta

Paramètres › Données › « Réinitialiser Acta… » efface vos données : projets, notes, accès et instantanés. C’est irréversible. Sauvegardez d’abord : la fenêtre vous le propose.

Ce qui reste : vos réglages et votre disposition, le plugin d’Acta pour votre agent, et le journal technique. Les modèles vocaux et les connexions du chat et du navigateur de l’agent restent aussi, sauf si vous cochez leurs cases. Vos propres fichiers, vos sauvegardes et les données d’Acta 0.7 ne sont pas touchés.

## Si Acta ne peut pas ouvrir sa base de données

La base de données ne se lit qu’avec sa clé. Si la clé manque, par exemple après une réinstallation du système, Acta le dit et ne touche pas au fichier. Importez une sauvegarde pour retrouver votre travail, ou repartez de zéro : l’ancien fichier est gardé.
