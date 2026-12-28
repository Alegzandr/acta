# Problèmes et questions

Quelque chose n’est pas là où vous l’attendez, ou ne marche pas. Cherchez votre question ici : chaque réponse dit quoi faire maintenant, et renvoie à la suite.

## Je ne retrouve pas quelque chose

### Ma note a disparu

Elle est rarement perdue. Le plus souvent, elle est dans la boîte de réception d’un autre projet : une note va dans le projet où vous étiez. Cliquez sur le champ de recherche de la barre de titre et tapez un de ses mots : cela cherche dans le texte de toutes les notes, dans tous les projets. Si la note a été classée, regardez sous « Classées » dans la boîte de réception : elle renvoie vers l’endroit où elle est allée. Si vous avez fermé la fenêtre sans enregistrer, rouvrez « Saisir une note » : votre brouillon y est encore.

### Un sujet ou un projet a disparu

Regardez dans cet ordre :

1. Sous la ligne « clos » de son projet, dans la barre latérale gauche : les sujets terminés et abandonnés y sont repliés.
2. Dans la corbeille, en bas de la barre latérale gauche. Ce qui est supprimé y reste 30 jours : sélectionnez-le et choisissez « Restaurer ».
3. Avec le champ de recherche de la barre de titre, par un mot de son titre. Il a pu changer d’epic.

### Tout a disparu

1. Utilisez Affichage › Réinitialiser la disposition. Cela remet seulement la fenêtre en ordre, rien ne peut être perdu.
2. Regardez le nom du projet : vous êtes peut-être dans un autre.
3. Regardez dans la corbeille, en bas de la barre latérale gauche.

Seulement si rien de cela n’aide, voyez les [instantanés](data.md#instantanés). En restaurer un ramène **tous** vos projets à un jour antérieur, sans ce que vous avez fait depuis.

Si Acta dit qu’il ne peut pas ouvrir sa base de données, voir [quoi faire](data.md#si-acta-ne-peut-pas-ouvrir-sa-base-de-données).

### J’ai fermé un onglet ou une fenêtre par erreur

Fichier › Rouvrir l’onglet fermé ramène un onglet. Le menu Affichage remet une vue masquée, comme le terminal. Une note que vous écriviez est encore dans « Saisir une note ».

### J’ai supprimé quelque chose par erreur

Édition › Annuler, ou `Mod+Z`, tout de suite. Plus tard, utilisez [la corbeille](data.md#la-corbeille).

## Je veux corriger quelque chose

### Mon agent s’est trompé

Dans le journal, un clic droit sur la ligne permet de la modifier, de changer son type ou de la supprimer. Dans l’état actuel ou la description, utilisez le crayon. Dites-le aussi à l’agent, pour qu’il ne le répète pas : « c’est faux, l’échéance est en mars ». S’il a retenu quelque chose de faux, voir [Ce qui est à vérifier](knowledge.md#ce-qui-est-à-vérifier).

### Une réunion a été mal traitée

Supprimez ce qui est faux depuis la page de la transcription, puis [traitez-la à nouveau](transcripts-and-voice.md#la-traiter-à-nouveau).

### Des notes ont été classées au mauvais endroit

Sous « Classées » dans la boîte de réception, remettez la note à traiter, puis classez-la à nouveau. Pour déplacer un sujet entier, faites-le glisser vers un autre epic dans la barre latérale gauche.

## Mon agent

### Il ne démarre pas, ou ne répond plus

Il vous attend peut-être : cherchez une question dans le terminal, et répondez-y. Sinon :

1. Lisez le terminal : son propre message y est.
2. Ouvrez Paramètres › Votre agent. Chaque ligne requise doit être cochée : installé et connecté.
3. Dans Paramètres › Réseau, choisissez « Tester la connexion ». Derrière le réseau d’une entreprise, voir [Réseaux et proxys](network.md).
4. Utilisez Outils › Redémarrer votre agent.

S’il dit que vous avez atteint une limite, c’est celle de votre abonnement : attendez le moment qu’il indique.

### Il ne connaît pas mon projet

Il doit démarrer depuis une page du projet : choisissez « Lancer votre agent » en haut de cette page. Dans votre propre terminal, le dossier doit être [rattaché](command-line.md#rattacher-un-dossier). S’il ne dit toujours rien d’Acta, relancez Outils › Configurer votre agent.

### Puis-je utiliser Acta sans agent ?

Acta est fait pour travailler avec un agent. Sans lui, les notes, les sujets, les questions, les dates et les rapports marchent quand même : vous classez vos notes [à la main](notes.md#classer-à-la-main).

## Acta

### Acta ne se met pas à jour

Il se met à jour au lancement : quittez-le et rouvrez-le. Votre version est dans Paramètres › À propos. S’il reste en retard, téléchargez la dernière version depuis la [page d’installation](https://acta.alegzandr.com/fr/install/) : vos données restent. Sur le réseau d’une entreprise, voir [Quand quelque chose échoue](network.md#quand-quelque-chose-échoue).

### Mon équipe peut-elle partager un projet ?

Pas en direct : chaque Acta est sur un ordinateur, sans serveur entre eux. Vous pouvez [transmettre des sujets](data.md#transmettre-des-sujets), autant de fois qu’il le faut, ou [exporter un rapport](clients.md#exporter-pour-le-client).

### Puis-je l’utiliser sur deux ordinateurs ?

Pas en même temps. Vous pouvez [passer](data.md#changer-dordinateur) de l’un à l’autre, mais rien ne les synchronise.

### Mon message est-il parti ?

Pas par Acta, qui ouvre seulement un brouillon. Regardez dans les messages envoyés de votre messagerie, ou dans Teams. Voir [Écrire à quelqu’un](people.md#écrire-à-quelquun).

### J’ai oublié un mot de passe

- **La phrase secrète d’une sauvegarde** : personne ne peut la retrouver. Faites une nouvelle sauvegarde.
- **Le mot de passe principal des accès** : personne ne peut le retrouver. Une sauvegarde faite quand les accès étaient déverrouillés contient encore les valeurs. Sinon, elles sont perdues : demandez de nouveaux mots de passe, puis recréez les accès.
- **Windows Hello a été réinitialisé** : votre [clé de récupération](vault.md#la-clé-de-récupération-sous-windows) ouvre les accès.

### Mon ordinateur est perdu ou volé

1. Changez les mots de passe rangés dans les accès, en commençant par les comptes administrateur, et prévenez les clients concernés.
2. Déconnectez l’ordinateur perdu du compte de votre agent, sur le site de son fournisseur, et des sites que vous utilisiez dans Acta.
3. Sur un nouvel ordinateur, installez Acta et importez votre dernière sauvegarde : voir [Changer d’ordinateur](data.md#changer-dordinateur).

Ce qu’une personne peut lire dépend de l’ordinateur :

- **Avec le chiffrement du disque**, rien si l’ordinateur était éteint. S’il était seulement verrouillé, c’est le mot de passe de votre session qui protège.
- **Sans lui, sous macOS**, tout ce qui est dans Acta, sauf les valeurs des accès. De même sous Linux quand la clé est dans [`acta.key`](privacy.md#ce-qui-est-sur-cet-ordinateur).
- **Sans lui, sous Windows et les autres Linux**, ce qui [n’est pas chiffré](privacy.md#ce-qui-nest-pas-chiffré), ou tout sauf les accès si cette personne peut ouvrir votre session.

Sans sauvegarde, votre travail est perdu : il n’en existe aucune autre copie.

### Signaler un problème

Écrivez-le dans les [issues sur GitHub](https://github.com/Alegzandr/acta/issues), avec votre version et votre système. Elles sont publiques : n’y mettez ni noms ni contenus.
