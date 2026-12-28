# Les accès

Les accès gardent les mots de passe, les clés et les autres secrets à côté du projet auquel ils appartiennent. Ils sont chiffrés une seconde fois, et vous seul pouvez les ouvrir.

## Les activer

Utilisez Outils › Activer les accès….

**Sous Windows**, les accès s’ouvrent avec Windows Hello : votre code PIN, votre visage ou votre empreinte. Si vous n’avez pas encore de code PIN, Acta vous envoie d’abord dans les paramètres de Windows.

Acta montre ensuite votre **clé de récupération** : 24 mots qui ouvrent les accès si Windows Hello est réinitialisé, ou sur un autre ordinateur, avec une [sauvegarde](#sauvegardes). Ils ne s’affichent qu’une fois. Imprimez-les, ou gardez-les sur un autre appareil.

**Sous macOS et Linux**, vous choisissez un mot de passe principal. Notez-le en lieu sûr.

> [!IMPORTANT]
> Personne ne peut récupérer les accès à votre place. Sous Windows, leurs valeurs sont perdues si vous n’avez plus ni Windows Hello ni la clé de récupération. Sous macOS et Linux, elles le sont si vous oubliez le mot de passe principal. Une [sauvegarde](#sauvegardes) faite quand les accès étaient ouverts contient encore les valeurs. Les titres, noms d’utilisateur et sites restent lisibles.

## Ajouter un accès

Utilisez Fichier › Nouvel accès et choisissez sa catégorie : compte, clé d’API, serveur, base de données, variables d’environnement, certificat ou note secrète.

- Un accès appartient à un projet, ou à tous les projets. Un nouvel accès va dans le projet sur lequel vous travaillez.
- « Définir… » enregistre une valeur secrète. « Générer… » en crée une solide pour vous.
- Pour des variables d’environnement, copiez le texte de votre fichier `.env`, puis choisissez « Coller un .env ». Acta lit le presse-papiers, le vide, et montre les noms trouvés avant de les ajouter.

Aller › Aller aux accès les montre tous. Un projet qui a des accès a aussi sa propre ligne Accès dans l’arborescence.

### Depuis un autre gestionnaire de mots de passe

Utilisez Outils › Importer des mots de passe… et choisissez le fichier exporté par votre gestionnaire. Acta lit les fichiers CSV de Bitwarden, 1Password, KeePassXC, Chrome et Firefox, et le JSON non chiffré de Bitwarden. Les codes à usage unique et les champs personnalisés viennent aussi, pas les fichiers joints. Avant d’ajouter quoi que ce soit, Acta dit combien d’accès il a trouvés et où ils iront : « Tous les projets », sauf si vous en choisissez un sous « Dans ». Pour plusieurs clients, importez un fichier pour chacun, dans son projet.

Votre agent n’y a pas droit tant que vous ne l’autorisez pas. Gardez l’autre gestionnaire jusqu’à avoir vérifié. Le fichier exporté contient encore tous les mots de passe en clair, alors ne l’enregistrez pas dans un dossier synchronisé : mettez-le à la corbeille quand Acta le propose, puis videz cette corbeille.

## Utiliser une valeur

Choisissez « Copier » à côté de la valeur. Acta vide le presse-papiers après 30 secondes. Sous macOS et Linux, une application d’historique du presse-papiers peut quand même garder la valeur. « Afficher » montre la valeur un court instant.

Les titres, noms d’utilisateur, sites et hôtes ne sont pas des valeurs secrètes : ils restent lisibles quand les accès sont verrouillés. Ne mettez pas de mot de passe dans un titre.

## Verrouiller

Les accès se verrouillent d’eux-mêmes :

- après 30 minutes sans utilisation, une durée à changer dans Paramètres › Accès ;
- quand l’ordinateur se met en veille ;
- sous Windows et macOS, quand vous verrouillez votre session, mais pas sous Linux ;
- quand Acta se ferme.

Outils › Verrouiller les accès les verrouille tout de suite. Faites-le quand vous vous absentez : tant que les accès sont ouverts, un programme lancé sous votre compte pourrait lire la mémoire d’Acta.

## La clé de récupération sous Windows

- Si Windows Hello n’ouvre plus les accès, tapez « Déverrouiller avec la clé de récupération… » dans le champ de recherche de la barre de titre, puis configurez à nouveau Windows Hello.
- « Remplacer la clé de récupération… » en crée une nouvelle. L’ancienne cesse d’ouvrir les accès, mais ouvre toujours les sauvegardes faites avant.

## Votre agent et les accès

Votre agent ne sait pas qu’un accès existe tant que vous n’avez pas activé « Autorisation », dans l’accès lui-même. Elle est désactivée pour tout nouvel accès.

Cochez ensuite ce que l’agent peut demander, sous « Utilisations autorisées » :

| Utilisation | Ce que fait Acta | Quand il vous demande |
|---|---|---|
| Se connecter à ses sites | Il remplit les champs, dans le navigateur de l’agent | À chaque fois, ou une fois par session |
| Envoyer des requêtes HTTPS | Il fait l’appel lui-même, seulement aux hôtes que vous indiquez, ou aux sites de l’accès | À chaque fois, ou une fois par session |
| L’utiliser dans une commande | Il donne la valeur à la commande | **À chaque fois**, en montrant la commande exacte |

L’accès ne suit pas un profil du navigateur : vérifiez lequel est ouvert avant de dire oui. « Une fois par session » dure jusqu’au verrouillage des accès. L’activité de l’accès garde chaque demande.

Votre agent voit le titre, le nom d’utilisateur, les sites et le nom des champs, jamais une valeur. Une commande que vous autorisez reçoit la valeur : lisez-la avant d’accepter, et refusez un script que vous ne connaissez pas. Si la commande affiche la valeur, Acta la masque dans ce que lit l’agent. C’est un filet, pas une garantie : une commande peut encore transformer la valeur, l’écrire dans un fichier ou l’envoyer ailleurs.

## Sauvegardes

Une [sauvegarde](data.md#sauvegarder) contient les accès, toujours scellés. Ce qui les ouvre sur un autre ordinateur dépend du moment où vous l’avez faite :

- **accès déverrouillés** : la phrase secrète de la sauvegarde suffit ;
- **accès verrouillés** : il faut aussi votre clé de récupération ou votre mot de passe principal.

Une transmission ne contient jamais les accès.
