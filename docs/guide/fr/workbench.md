# L’espace de travail

Acta tient dans une fenêtre. Les pages sont au milieu, avec des vues autour : projets, terminal, fichiers, commits, sessions. Vous pouvez tout déplacer, masquer et diviser.

## La palette

La palette est le champ de recherche de la barre de titre. `Mod+K` l’ouvre aussi. Tapez quelques lettres pour trouver un sujet, un document ou une commande. Toutes les commandes y sont, avec leur raccourci.

- `Enter` ouvre le résultat, et `Mod+Enter` l’ouvre dans un nouvel onglet.
- Si rien ne correspond, `Enter` crée un sujet avec ce que vous avez tapé.
- Dans un terminal, utilisez `Mod+Shift+K` : sous Windows et Linux, `Mod+K` appartient au shell.

## Menus

Sous Windows et Linux, les menus sont dans la barre de titre, ou derrière son bouton Menu quand la fenêtre est trop étroite pour eux. Appuyez sur `Alt` ou `F10` pour y aller au clavier. Sous macOS, ils sont dans la barre des menus du système.

Le menu **Page** change avec la page : il contient ce que vous pouvez faire du sujet, du document ou du contact que vous lisez.

Dans ce guide, le menu Affichage est celui que macOS nomme Présentation.

## Onglets

| Raccourci | Ce qu’il fait |
|---|---|
| `Mod+Enter` | Ouvrir la ligne sélectionnée dans un nouvel onglet |
| `Ctrl+Tab`, `Ctrl+Shift+Tab` | Onglet suivant et précédent |
| `Mod+W` | Fermer l’onglet |
| `Mod+Shift+T` | Rouvrir l’onglet fermé |

À la souris : le menu Fichier ferme un onglet et rouvre un onglet fermé par erreur, et un clic droit sur un onglet donne le reste. Aller › Précédent et Aller › Suivant parcourent les pages de l’onglet.

## Vues

Le menu Affichage montre et masque chaque vue.

| Raccourci | Ce qu’il affiche |
|---|---|
| `Mod+B` | La barre latérale gauche |
| `Mod+Shift+B` | La barre latérale droite |
| `Mod+J` | Le panneau du bas |
| ``Ctrl+` `` | Le terminal |
| `Mod+Shift+E` | Les fichiers |
| `Mod+Shift+G` | Les commits |
| `Mod+Shift+H` | Le chat |

### Réorganiser

Faites glisser l’onglet d’une vue vers un autre côté de la fenêtre. Faites glisser l’onglet d’une page vers le bord d’une page pour diviser la zone en deux, ou appuyez sur `Mod+\`.

- Affichage › Disposition › Agrandir au maximum la zone active, ou `Mod+Shift+Enter`, donne toute la fenêtre à une zone. Le refaire revient en arrière.
- La croix sur l’onglet d’une vue la masque. Ce qui y tourne continue.
- Affichage › Annuler le changement de disposition reprend le dernier déplacement.
- Affichage › Réinitialiser la disposition remet tout à sa place.

## Sans la souris

- `F6` et `Shift+F6` passent d’une zone à l’autre.
- `Mod+1`, `Mod+2` et `Mod+3` vont aux projets, à la page et au terminal.
- `Tab` se déplace à l’intérieur d’une zone.
- `Mod+/` montre tous les raccourcis, et vous pouvez y faire une recherche.

Dans un terminal, la plupart des raccourcis vont au shell sous Windows et Linux, car il a besoin de `Ctrl`. Sous macOS, ceux en `Cmd` vont à Acta, sauf `Cmd+Z` et `Cmd+Shift+Z`. Ceux-ci marchent sur tous les systèmes :

- `Mod+Shift` avec `K` (palette), `J` (terminal), `B` (barre latérale droite), `E` (fichiers), `G` (commits), `H` (chat) ou `Enter` (toute la fenêtre) ;
- `F6`, `Shift+F6`, `Ctrl+Tab`, `Ctrl+Shift+Tab`, `Mod+1`, `Mod+2`, `Mod+3` et ``Ctrl+` `` ;
- pour copier et coller, `Ctrl+Shift+C` et `Ctrl+Shift+V`, ou `Cmd+C` et `Cmd+V` sous macOS.

Sous Windows et Linux, les autres raccourcis avec `Shift`, comme `Ctrl+Shift+T`, n’y fonctionnent pas.

## Annuler

Édition › Annuler, ou `Mod+Z`, annule la dernière chose que vous avez faite dans Acta, même sur une autre page : une suppression, un déplacement, un statut, une note classée. `Mod+Shift+Z` la refait. Dans un texte que vous modifiez, les deux agissent sur le texte.

Acta ne demande confirmation que pour ce qui ne peut pas être annulé.

## Confort de lecture

- **Thème** : Affichage › Thème, clair ou sombre, ou comme le système.
- **Zoom** : `Mod+=` et `Mod+-` changent tout, `Mod+0` revient à 100 %.
- **Taille du texte**, dans Paramètres › Apparence, ne change que les journaux, les notes et les documents.
- **Texte du terminal** : les deux derniers éléments de Affichage › Zoom.
- **Les sections** d’une page se replient. `Mod+Shift+[` les replie toutes, et `Mod+Shift+]` les déplie.
- **Langue** : Paramètres › Apparence. À son premier démarrage, Acta prend la langue de votre système. Ce que vous et votre agent écrivez n’est jamais traduit.

## Là où vous en étiez

Quand vous rouvrez Acta, vos onglets, votre disposition et vos textes non enregistrés sont comme vous les avez laissés.
