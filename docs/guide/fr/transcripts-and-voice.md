# Réunions et dictée

Acta peut prendre la transcription d’une réunion et en tirer des décisions, des questions et des sujets. Il peut aussi écrire ce que vous dites.

## Transcriptions de réunion

Acta n’enregistre pas les réunions. Il prend le texte produit par un autre outil, comme votre application de visioconférence.

### En ajouter une

1. Ouvrez le sujet ou l’epic dont parlait la réunion, ou le projet si elle portait sur l’ensemble.
2. Utilisez Fichier › Ajouter une transcription.
3. Collez le texte, déposez un fichier, ou choisissez-en un : `.vtt`, `.srt`, `.txt`, `.md` ou `.docx`.
4. Vérifiez le titre, la date et les participants. Acta propose le jour écrit en haut du texte ou dans le nom du fichier, et les personnes qu’il trouve.
5. Choisissez « Ajouter ».

Une transcription peut avoir jusqu’à 20 000 lignes, et son fichier peser jusqu’à 10 Mo.

### La lire

Appuyez sur `Mod+F` sur sa page pour trouver un mot ou un nom. Sélectionnez des lignes pour les copier : chacune garde son heure et la personne qui parle.

### La traiter

Choisissez « Traiter avec Claude Code » sur sa page. Claude Code démarre dans le terminal à côté, lit tout le texte, puis classe ce qui en ressort :

- les décisions, dans le journal ;
- les questions posées à quelqu’un, avec la personne et la date ;
- les actions, en nouveaux sujets ou en prochaines étapes ;
- les faits à retenir, en mémoires.

Tant qu’un projet n’a pas de sujet, « Pour commencer » sur sa page vous mène à la réunion à traiter.

La page de la transcription montre ensuite tout ce qui en a été tiré. Si le résultat ne convient pas, utilisez Page › Marquer comme non traitée et relancez le traitement.

Claude Code ne modifie et ne supprime jamais une transcription.

## Dictée

La dictée fonctionne dans les notes, et dans les éditeurs des descriptions, des entrées et des documents. Votre voix est transformée en texte sur votre ordinateur. Elle n’est envoyée nulle part, et jamais enregistrée.

### La configurer

Appuyez sur `Mod+Shift+Space` dans une note, ou choisissez le micro. La première fois, Acta propose de télécharger un modèle Whisper adapté à votre ordinateur. C’est la seule fois où la dictée utilise Internet.

Sous macOS, vous pouvez utiliser à la place la reconnaissance du système, sans rien télécharger.

### Dicter

Appuyez sur `Mod+Shift+Space` pour commencer, et une autre fois pour arrêter. Ou maintenez le raccourci pendant que vous parlez. Le texte apparaît à l’endroit de votre curseur.

La dictée s’arrête d’elle-même après une minute de silence, et après 10 minutes.

### Réglages

Outils › Paramètres de la voix contient :

- **Modèle** : les plus grands sont plus précis et plus lents. Chacun affiche sa taille, et peut être supprimé.
- **Utiliser la carte graphique** : plus rapide avec les grands modèles.
- **Langue** : anglais ou français, ou détectée. Choisissez-en une si la dictée les confond.
- **Micro** : celui à écouter.

Si rien n’est entendu, vérifiez le micro à cet endroit, puis vérifiez que votre système autorise Acta à l’utiliser.
