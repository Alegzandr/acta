# Les accès

Les accès gardent les mots de passe, les clés et les autres secrets à côté du projet auquel ils appartiennent. Ils sont chiffrés une seconde fois, et vous seul pouvez les ouvrir.

## Les activer

Utilisez Outils › Activer les accès….

**Sous Windows**, les accès s’ouvrent avec Windows Hello : votre code PIN, votre visage ou votre empreinte. Si vous n’avez pas encore de code PIN, Acta vous envoie d’abord dans les paramètres de Windows.

Acta montre ensuite votre **clé de récupération** : 24 mots qui ouvrent les accès si Windows Hello est réinitialisé, ou si vous changez d’ordinateur. Ils ne s’affichent qu’une fois. Imprimez-les, ou gardez-les sur un autre appareil.

**Sous macOS et Linux**, vous choisissez un mot de passe principal. Notez-le en lieu sûr.

> [!IMPORTANT]
> Personne ne peut récupérer les accès à votre place. Sous Windows, leurs valeurs sont perdues si vous n’avez plus ni Windows Hello ni la clé de récupération. Sous macOS et Linux, elles le sont si vous oubliez le mot de passe principal. Les titres, noms d’utilisateur et sites restent lisibles.

## Ajouter un accès

Utilisez Fichier › Nouvel accès et choisissez sa catégorie : compte, clé d’API, serveur, base de données, variables d’environnement, certificat ou note secrète.

- Un accès appartient à un projet, ou à tous les projets. Un nouvel accès va dans le projet sur lequel vous travaillez.
- « Définir… » enregistre une valeur secrète. « Générer… » en crée une solide pour vous.
- Pour des variables d’environnement, copiez le texte de votre fichier `.env`, puis choisissez « Coller un .env ». Acta lit le presse-papiers, le vide, et montre les noms trouvés avant de les ajouter.

Aller › Aller aux accès les montre tous. Un projet qui a des accès a aussi sa propre ligne Accès dans l’arborescence.

### Depuis un autre gestionnaire de mots de passe

Utilisez Outils › Importer des mots de passe… et choisissez le fichier exporté par votre gestionnaire. Acta lit les fichiers CSV de Bitwarden, 1Password, KeePassXC, Chrome et Firefox, et le JSON non chiffré de Bitwarden.

Le fichier exporté contient encore tous les mots de passe en clair : mettez-le à la corbeille quand Acta le propose, puis videz cette corbeille.

## Utiliser une valeur

Choisissez « Copier » à côté de la valeur. Acta vide le presse-papiers après 30 secondes. « Afficher » montre la valeur un court instant.

Les titres, noms d’utilisateur, sites et hôtes ne sont pas des valeurs secrètes : ils restent lisibles quand les accès sont verrouillés. Ne mettez pas de mot de passe dans un titre.

## Verrouiller

Les accès se verrouillent d’eux-mêmes :

- après 30 minutes sans utilisation ;
- quand l’ordinateur se met en veille ;
- sous Windows, quand vous verrouillez votre session ;
- quand Acta se ferme.

Outils › Verrouiller les accès les verrouille tout de suite. Faites-le quand vous vous absentez : tant que les accès sont ouverts, un programme lancé sous votre compte pourrait lire la mémoire d’Acta.

## La clé de récupération sous Windows

- Si Windows Hello n’ouvre plus les accès, lancez « Déverrouiller avec la clé de récupération… » depuis la palette, puis configurez à nouveau Windows Hello.
- « Remplacer la clé de récupération… » en crée une nouvelle. L’ancienne cesse d’ouvrir les accès, mais ouvre toujours les sauvegardes faites avant.

## Votre agent et les accès

Votre agent ne sait pas qu’un accès existe tant que vous n’avez pas activé son autorisation, dans l’accès lui-même. Elle est désactivée pour tout nouvel accès.

Une fois activée, les sessions qui travaillent là où l’accès est rangé voient son titre, son nom d’utilisateur, ses sites et le nom de ses champs, jamais une valeur. Elles peuvent demander à l’utiliser, de la façon que vous permettez :

- se connecter aux sites de l’accès, dans le navigateur de l’agent ;
- appeler une API, seulement sur les hôtes que vous indiquez, ou sur les sites de l’accès si vous n’en indiquez aucun ;
- lancer une commande qui a besoin de la valeur. Vous approuvez chaque commande.

Acta affiche la demande et attend votre réponse. Vous choisissez si elle revient à chaque fois ou une fois par session, jusqu’au verrouillage des accès, sauf pour les commandes, qui demandent toujours. L’activité de l’accès garde chaque demande.

Votre agent ne voit jamais la valeur : Acta remplit le champ ou fait l’appel lui-même. Une commande que vous autorisez, elle, la reçoit : lisez-la avant d’accepter.

## Sauvegardes

Une [sauvegarde](data.md#sauvegarder) contient les accès, toujours scellés. Pour les ouvrir sur un autre ordinateur, il vous faut la phrase secrète de la sauvegarde, puis votre clé de récupération ou votre mot de passe principal. Une transmission ne contient jamais les accès.
