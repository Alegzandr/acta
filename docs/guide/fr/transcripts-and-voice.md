# Réunions et dictée

Acta peut prendre la transcription d’une réunion et en tirer des décisions, des questions et des sujets. Il peut aussi écrire ce que vous dites.

## Transcriptions de réunion

Acta n’enregistre pas les réunions. Il prend le texte produit par un autre outil, comme Teams, Meet ou Zoom.

### En ajouter une

1. Ouvrez le sujet ou l’epic dont parlait la réunion, ou le projet si elle portait sur l’ensemble.
2. Utilisez Fichier › Ajouter une transcription.
3. Collez le texte, déposez un fichier, ou choisissez-en un : `.vtt`, `.srt`, `.txt`, `.md` ou `.docx`.
4. Vérifiez le titre, la date et les participants. Acta propose ce qu’il trouve dans le texte.
5. Choisissez « Ajouter ».

Une transcription peut avoir jusqu’à 20 000 lignes et un million de caractères, et son fichier peser jusqu’à 10 Mo pour Word, 5 Mo pour les autres. Si vous n’avez qu’un enregistrement, faites-en d’abord un texte : Acta ne le fait pas.

### La traiter

Choisissez « Traiter avec votre agent » sur sa page. L’agent lit tout le texte, puis classe ce qui en ressort :

- les décisions, dans le journal ;
- les questions posées à quelqu’un, avec la personne et la date ;
- les actions, en nouveaux sujets ou en prochaines étapes ;
- les faits à retenir, en mémoires.

Pour une synthèse rédigée, demandez-la ensuite : « écris une synthèse d’une page de cette réunion dans un document ».

Il les écrit directement, et la page de la transcription les montre tous : lisez la liste, ouvrez une ligne pour la corriger ou la supprimer, et vérifiez aussi l’état actuel du sujet. Votre agent ne modifie jamais la transcription elle-même.

> [!NOTE]
> Ajouter une transcription n’envoie rien. Votre agent la lit ensuite quand vous la traitez, et peut la lire pendant tout travail dans le même projet : ce qu’il lit va chez son fournisseur. Si les participants ou votre client ne le permettent pas, ne l’ajoutez pas. Vérifiez d’abord si votre abonnement [utilise vos conversations pour l’entraînement](privacy.md#est-ce-que-cela-sert-à-entraîner-des-modèles). Voir [Ce qui sort de cet ordinateur](privacy.md#ce-qui-sort-de-cet-ordinateur).

### La traiter à nouveau

1. Supprimez ce qui est faux, depuis la liste sur la page de la transcription.
2. Utilisez Page › Marquer comme non traitée.
3. Choisissez à nouveau « Traiter avec votre agent ». Il laisse de côté ce qui est déjà dans Acta. Pour repartir de rien, supprimez d’abord toute la liste.

### La lire

Appuyez sur `Mod+F` sur sa page pour trouver un mot ou un nom. Sélectionnez des lignes pour les copier : chacune garde son heure et la personne qui parle.

## Dictée

La dictée fonctionne dans les notes, et dans les éditeurs des descriptions, des entrées et des documents. Votre voix est transformée en texte sur votre ordinateur. Elle n’est envoyée nulle part, et jamais enregistrée.

### La configurer

Choisissez le micro dans une note, ou appuyez sur `Mod+Shift+Space`. La première fois, Acta propose de télécharger un modèle Whisper adapté à votre ordinateur. C’est la seule fois où la dictée utilise Internet.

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
