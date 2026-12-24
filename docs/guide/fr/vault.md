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

- Un accès appartient à un projet, ou à tous les projets.
- « Définir… » enregistre une valeur secrète. « Générer… » en crée une solide pour vous.
- Pour des variables d’environnement, copiez le texte de votre fichier `.env`, puis choisissez « Coller un .env ». Acta lit le presse-papiers, le vide, et montre les noms trouvés avant de les ajouter.

Aller › Aller aux accès les montre tous. Un projet qui a des accès a aussi sa propre ligne Accès dans l’arborescence.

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

## Claude Code et les accès

Claude Code n’a pas accès à ce que vous gardez ici. Il ne peut ni voir ni utiliser une valeur.

## Sauvegardes

Une [sauvegarde](data.md#sauvegarder) contient les accès, toujours scellés. Pour les ouvrir sur un autre ordinateur, il vous faut la phrase secrète de la sauvegarde, puis votre clé de récupération ou votre mot de passe principal. Une transmission ne contient jamais les accès.
