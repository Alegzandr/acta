# Problèmes et questions

Quelque chose n’est pas là où vous l’attendez, ou ne marche pas. Cherchez votre question ici : chaque réponse dit quoi faire maintenant, et renvoie à la suite.

## Je ne retrouve pas quelque chose

### J’ai écrit une note et elle n’est plus là

Elle est le plus souvent dans la boîte de réception d’un autre projet : une note va dans le projet où vous étiez. Appuyez sur `Mod+K` et tapez un de ses mots : cela cherche dans le texte de toutes les notes, dans tous les projets. Si la note a été classée, regardez sous « Classées » dans la boîte de réception : elle renvoie vers l’endroit où elle est allée. Si vous avez fermé la fenêtre sans enregistrer, rouvrez « Saisir une note » : votre brouillon y est encore.

### Un sujet ou un projet a disparu

Regardez dans cet ordre :

1. Sous la ligne « clos » de son projet, dans la barre latérale gauche : les sujets terminés et abandonnés y sont repliés.
2. Dans la corbeille, en bas de la barre latérale gauche. Ce qui est supprimé y reste 30 jours : sélectionnez-le et choisissez « Restaurer ».
3. Avec `Mod+K`, par un mot de son titre. Il a pu changer d’epic.

### Tout a disparu

Si seule la disposition a changé, utilisez Affichage › Réinitialiser la disposition. Si un projet est vraiment vide, regardez dans la corbeille. Si cela ne suffit pas, un [instantané](data.md#instantanés) ramène un jour antérieur.

### J’ai supprimé quelque chose par erreur

`Mod+Z`, tout de suite. Plus tard, utilisez [la corbeille](data.md#la-corbeille).

## Je veux corriger quelque chose

### Mon agent a écrit quelque chose de faux

Un clic droit sur l’entrée permet de la modifier, de changer son type ou de la supprimer. Dites-le aussi à l’agent, pour qu’il ne le répète pas : « c’est faux, l’échéance est en mars ». S’il a retenu quelque chose de faux, voir [Ce qui est à vérifier](knowledge.md#ce-qui-est-à-vérifier).

### Une réunion a été mal traitée

Supprimez ce qui est faux depuis la page de la transcription, puis [traitez-la à nouveau](transcripts-and-voice.md#la-traiter-à-nouveau).

### Des notes ont été classées au mauvais endroit

Sous « Classées » dans la boîte de réception, remettez la note à traiter, puis classez-la à nouveau. Pour déplacer un sujet entier, faites-le glisser vers un autre epic dans la barre latérale gauche.

## Mon agent

### Il ne démarre pas, ou ne répond pas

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
- **Le mot de passe principal des accès, ou Windows Hello** : voir [les accès](vault.md#les-activer).

### Signaler un problème

Écrivez-le dans les [issues sur GitHub](https://github.com/Alegzandr/acta/issues), avec votre version et votre système. Elles sont publiques : n’y mettez ni noms ni contenus.
