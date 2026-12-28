# Travailler pour des clients

Vous travaillez pour plusieurs clients à la fois, et ce qui appartient à l’un ne doit pas arriver chez l’autre. Ce chapitre suit une mission, du premier jour au dernier.

## Un projet par client

Créez un projet pour chaque client, avec son dossier ou sans dossier. C’est ce qui les sépare :

| Quoi | D’un projet à l’autre |
|---|---|
| Notes, sujets, décisions, documents, fichiers, transcriptions | Séparés. Acta refuse de donner à votre agent quoi que ce soit d’un autre projet. |
| Contacts et accès | Séparés, sauf si vous en ouvrez un à « tous les projets ». |
| Dossiers de travail | Séparés dans Acta. Votre agent tourne sur votre ordinateur : il peut ouvrir d’autres dossiers si vous l’y autorisez. |
| Connexions du navigateur de l’agent | Partagées, sauf si vous créez [un profil par client](browser.md#plusieurs-profils). |
| Le chat | Partagé : un seul compte pour tous. |

Deux habitudes aident :

- Regardez le nom du projet dans la fenêtre quand vous [saisissez une note](notes.md#saisir-une-note).
- Démarrez l’agent depuis une page du client, pas sans projet.

Le dossier d’un projet sans dossier, dans `acta-projects`, porte le nom du projet. Si le nom du client ne doit pas apparaître sur le disque, utilisez un nom de code.

## Préparer une mission

1. Créez le projet, puis ajoutez les adresses du client avec « Lien », sous le titre : environnements, tableaux, fichiers partagés.
2. Mettez les mots de passe et les clés que vous recevez dans les [accès](vault.md), dans ce projet.
3. Ajoutez les personnes en contacts, avec la façon de s’adresser à elles.
4. Écrivez ce que vous savez dans des notes, et choisissez « Classer avec votre agent ».
5. Dites à votre agent les règles du client, pour qu’il les suive : « retiens qu’aucune donnée personnelle ne va dans les documents ».

## Ce que vous pouvez dire à votre client

Un client demande souvent où vont ses données. Voici ce que vous pouvez répondre :

- Acta garde tout sur votre ordinateur, dans une base de données chiffrée. Il n’y a pas de serveur Acta.
- Ce que votre agent lit pour travailler va chez son fournisseur, selon les conditions de **votre** abonnement. Cela comprend une transcription que vous lui faites traiter.
- Les mots de passe rangés dans les accès ne sont pas montrés à l’agent.

Demandez donc l’accord du client avant que votre agent travaille sur ses documents, et vérifiez dans votre abonnement si vos conversations peuvent servir à entraîner des modèles. [Confidentialité](privacy.md#ce-qui-sort-de-cet-ordinateur) dit où. Ce qui ne doit pas sortir, gardez-le hors du projet, ou traitez-le sans l’agent.

## Exporter pour le client

Pour dire à un client où en est un projet, sans lui donner Acta :

1. Ouvrez le projet, puis utilisez Fichier › Exporter pour le client….
2. Choisissez tout le projet ou les 7 derniers jours, et Word ou PDF.
3. Décochez ce que le client ne doit pas lire. La page à côté de la liste montre exactement ce que dira le fichier : relisez-la.
4. Enregistrez le fichier, et envoyez-le comme vous voulez.

Il contient l’état des sujets, les décisions, les questions en suspens et ce qui reste à faire. Décocher un sujet retire aussi ses décisions et ses questions. L’état actuel et les tâches d’un sujet sont décochés au départ, car votre agent les écrit pour lui-même. Acta retient vos choix pour la fois suivante.

Les accès, les notes, l’avancement, les connaissances, les transcriptions, les liens et les fichiers n’y sont jamais, ni les numéros propres à Acta, comme `T-12`. Le fichier n’est pas chiffré : quiconque l’a peut le lire.

## Passer la main à un collègue

Voir [Transmettre des sujets](data.md#transmettre-des-sujets) : un fichier contient les sujets que vous choisissez, et votre collègue l’ouvre dans son Acta.

## En fin de mission

Pour ne rien garder d’un client sur votre ordinateur, suivez cette liste. Rendez ou exportez d’abord ce que vous devez : la plus grande partie est irréversible.

1. **Le projet.** Supprimez-le. Dans la corbeille, utilisez « Supprimer définitivement… » et cochez « Supprimer aussi les instantanés ». Acta prend un nouvel instantané de tout ce qui reste, puis supprime les autres : vos autres projets ne peuvent plus revenir à un jour antérieur.
2. **Ce qui était ouvert à « tous les projets ».** Parcourez Aller › Aller aux contacts et Aller › Aller aux accès, supprimez ce qui est au client, puis supprimez-le définitivement dans la corbeille.
3. **Le navigateur de l’agent.** Supprimez le profil du client dans Paramètres › Navigateur, ou utilisez « Effacer les données du navigateur… ».
4. **Le dossier de travail**, et celui de `acta-projects` si Acta l’a créé. Acta ne supprime jamais vos fichiers.
5. **Les conversations de votre agent.** L’agent les garde sur votre ordinateur, et son fournisseur garde sa propre copie : voir [Ce qui n’est pas chiffré](privacy.md#ce-qui-nest-pas-chiffré). Supprimez aussi les chats du client sur le site du fournisseur.
6. **Vos fichiers** : les sauvegardes qui contiennent ce projet, les rapports, les transmissions, les transcriptions que vous aviez enregistrées.
7. **Les accès eux-mêmes.** Demandez au client de fermer vos comptes et de changer les mots de passe que vous connaissiez.

Le projet est déjà supprimé définitivement, sans les instantanés ? Utilisez Paramètres › Données › « Supprimer les instantanés… ».
