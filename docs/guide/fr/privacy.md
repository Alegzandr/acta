# Confidentialité

Ce que vous écrivez dans Acta reste sur votre ordinateur. Il n’y a ni compte Acta, ni serveur Acta, ni suivi d’utilisation.

## Ce qui est sur cet ordinateur

Tous vos éléments sont dans une seule base de données chiffrée : projets, notes, fichiers joints, connaissances, contacts, transcriptions. Les instantanés sont chiffrés de la même façon. Pour les méthodes, voir [Quel chiffrement](#quel-chiffrement).

| Système | Dossier |
|---|---|
| Windows | `%LOCALAPPDATA%\ActaStore` |
| macOS | `~/Library/Application Support/Acta/store` |
| Linux | `~/.local/share/acta/store` |

L’endroit où se trouve la clé de la base de données dépend du système :

- **Windows** : dans le Gestionnaire d’identification de Windows.
- **Linux** : dans le Secret Service, qui garde les mots de passe du système. S’il n’y en avait pas quand Acta a créé sa base de données, la clé est dans le fichier `acta.key`, dans le dossier des données.
- **macOS** : toujours dans le fichier `acta.key`, dans le dossier des données.

Quand la clé n’est pas dans le dossier des données, une personne qui copie ce dossier ne peut pas lire vos données. Quand `acta.key` s’y trouve, elle le peut : ne partagez pas de copie de ce dossier.

Sur tous les systèmes, activez le chiffrement de votre disque : certaines choses ci-dessous ne sont pas chiffrées par Acta.

Dans tous les cas, cela ne protège pas vos données d’un programme lancé sous votre propre compte. Votre agent en est un : les outils d’Acta le gardent dans son projet, mais une commande que vous lui permettez peut ouvrir tout fichier que vous pouvez ouvrir. Lisez ce qu’il demande. Pour les mots de passe et les clés, utilisez les [accès](vault.md), qui ont leur propre verrou.

## Ce qui n’est pas chiffré

- Vos réglages, la disposition, la liste des onglets ouverts et les pourcentages d’utilisation de votre forfait. Ils ne contiennent ni titre ni texte.
- `linked-folders` : des empreintes de vos dossiers de travail, pour qu’une session de votre agent sache aussitôt si Acta connaît son dossier. Les chemins eux-mêmes n’y sont pas.
- Les cookies et les données de site du chat et du navigateur de l’agent, dans le dossier des données, comme dans tout navigateur. Ce que garde une extension s’y trouve aussi.
- Un fichier joint, tant que vous l’avez ouvert dans une autre application. Voir [quand la copie est supprimée](notes.md#travailler-avec-les-fichiers-joints).
- Les fichiers que vous enregistrez vous-même, avec « Enregistrer comme fichier… » par exemple.
- Les dossiers qu’Acta crée dans `acta-projects`, dans votre dossier personnel, pour les projets qui n’en ont pas. Chacun porte le nom de son projet et contient ce que votre agent y écrit. Pour qu’un nom n’apparaisse pas sur le disque, choisissez d’abord un dossier vous-même.
- Le journal technique d’Acta. Il contient des messages techniques, pas vos textes.
- Les conversations de votre agent. C’est l’agent, et non Acta, qui les garde sur votre ordinateur, et elles comprennent ce qu’il a lu dans Acta. Claude Code les garde en clair dans `~/.claude/projects/`, pendant 30 jours par défaut : le réglage `cleanupPeriodDays` change cette durée. Voir [sa documentation](https://code.claude.com/docs/en/data-usage) (en anglais).

Vos dossiers de travail sont à vous. Acta n’y écrit qu’un fichier, `.claude/settings.local.json`, pour le réglage de la mémoire de Claude Code et les règles de commit, et dit à git de le laisser de côté.

## Ce qui sort de cet ordinateur

**Ce que votre agent lit va chez son fournisseur**, comme Anthropic pour Claude Code. Quand il travaille avec Acta, le résumé et les éléments qu’il consulte entrent dans sa conversation, comme les fichiers qu’il lit. Cela comprend votre nom, votre fonction et les contacts cités dans le travail. Les conditions de votre forfait chez ce fournisseur s’appliquent.

Ce que votre agent ne lit pas reste ici, et Acta ne lui donne rien de vos autres projets. Dans le projet sur lequel il travaille, il peut tout consulter, transcriptions comprises. Pour garder quelque chose hors de sa portée, ne l’écrivez pas dans ce projet. Les valeurs des accès ne lui sont jamais montrées, mais une commande que vous autorisez peut en [recevoir une](vault.md#votre-agent-et-les-accès). Il lit le titre, le nom d’utilisateur et les sites des accès que vous lui avez ouverts.

Les autres connexions sont dans [Réseaux et proxys](network.md#à-quoi-acta-se-connecte). Aucune ne transporte vos éléments. La recherche d’une mise à jour n’envoie aucun identifiant de vous ou de votre installation. GitHub voit votre adresse IP, comme tout site que vous visitez.

### Est-ce que cela sert à entraîner des modèles ?

Cela dépend de votre abonnement, pas d’Acta. Cherchez le réglage dans votre compte :

- **Claude Code** : avec Free, Pro, Max et Ultra, vous choisissez dans [les réglages de confidentialité de Claude](https://claude.ai/settings/data-privacy-controls). Les conversations de Team et Enterprise ne servent pas à l’entraînement. Voir [sa documentation](https://code.claude.com/docs/en/data-usage) (en anglais).

<!-- only with: codex gemini -->
### Avec Codex ou Gemini

- **Codex** : dans ChatGPT, Paramètres, puis Gestion des données. Regardez-y avant de lui donner les documents d’un client.
- **Gemini** : les réglages d’Antigravity, le programme que lance Acta. Voir [ses questions et réponses](https://www.antigravity.google/docs/faq) (en anglais).

### Effacer les conversations de votre agent

- **Claude Code** : supprimez les dossiers du client dans `~/.claude/projects/` (sous Windows, `%USERPROFILE%\.claude\projects`). Chacun porte comme nom le chemin de son dossier de travail. Pour la copie d’Anthropic, cherchez « Delete sessions stored by Anthropic » dans les paramètres de claude.ai.

<!-- only with: codex gemini -->
### Effacer celles de Codex ou de Gemini

- **Codex** : ses conversations sont dans `~/.codex/sessions`, par date. Pour la copie d’OpenAI, voir la gestion des données de votre compte.
- **Gemini** : elles sont dans `~/.gemini/antigravity-cli`, dans `conversations`. Pour la copie de Google, voir les paramètres de votre compte Google.

## Quel chiffrement

| Quoi | Comment |
|---|---|
| La base de données et les instantanés | SQLCipher (AES-256), avec une clé aléatoire de 256 bits |
| Les sauvegardes et les transmissions | Le format [age](https://age-encryption.org) : ChaCha20-Poly1305, avec une clé tirée de votre phrase secrète par scrypt |
| Les valeurs des accès | XChaCha20-Poly1305, en plus de la base de données |
| Le mot de passe principal | scrypt, qui rend chaque essai lent et coûteux |

Le code est [public](https://github.com/Alegzandr/acta), avec les [décisions](https://github.com/Alegzandr/acta/tree/main/docs/decisions) qui l’expliquent (en anglais). Aucune société extérieure ne l’a audité.

## Votre voix

La dictée se fait sur votre ordinateur. Le son n’est jamais envoyé, ni enregistré.

## Sites web et liens

Acta ne charge pas les images du web présentes dans vos textes : ouvrir une note ne contacte personne. Un lien s’ouvre dans votre navigateur, seulement quand vous cliquez dessus.

## Tout supprimer

1. Dans Paramètres › Votre agent, choisissez « Retirer de votre agent ».
2. Dans Paramètres › Données, choisissez « Réinitialiser Acta… ». Cochez les cases pour supprimer aussi les connexions et les modèles vocaux. Vos réglages et le journal technique restent.
3. Désinstallez Acta. Sous Windows, utilisez la liste des applications installées du système. Pour macOS et Linux, voir la [page d’installation](https://github.com/Alegzandr/acta/blob/main/docs/install.md#uninstall) (en anglais).
4. Supprimez le dossier des données, indiqué en haut de cette page. Une clé restée dans le gestionnaire de mots de passe du système n’ouvre plus rien. Sous macOS, supprimez aussi le dossier du journal technique, `~/Library/Logs/Acta` ; sous Linux, `~/.local/state/acta`. Sous Windows, ce journal est dans le dossier des données.

Vos sauvegardes, les fichiers que vous avez enregistrés vous-même, les dossiers de `acta-projects` et les conversations de votre agent ne sont pas dans ces dossiers. Supprimez-les vous-même si vous le souhaitez.

Désinstaller seulement garde vos données : vous les retrouverez si vous réinstallez Acta.
