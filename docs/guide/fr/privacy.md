# Confidentialité

Ce que vous écrivez dans Acta reste sur votre ordinateur. Il n’y a ni compte Acta, ni serveur Acta, ni suivi d’utilisation.

## Ce qui est sur cet ordinateur

Tous vos éléments sont dans une seule base de données chiffrée : projets, notes, fichiers joints, connaissances, contacts, transcriptions. Les instantanés sont chiffrés de la même façon.

| Système | Dossier |
|---|---|
| Windows | `%LOCALAPPDATA%\ActaData` |
| macOS | `~/Library/Application Support/Acta/data` |
| Linux | `~/.local/share/acta/data` |

La clé de la base de données est dans le Gestionnaire d’identification de Windows, ou dans le Secret Service sous Linux. Sous macOS, c’est un fichier privé, à côté des données.

Cela protège vos données si quelqu’un copie les fichiers. Cela ne les protège pas d’un programme lancé sous votre propre compte. Pour les mots de passe et les clés, utilisez les [accès](vault.md), qui ont leur propre verrou.

## Ce qui n’est pas chiffré

- Vos réglages, la disposition, la liste des onglets ouverts et les pourcentages d’utilisation de votre forfait Claude. Ils ne contiennent ni titre ni texte.
- Les cookies du chat et du navigateur de l’agent, gérés par la vue web de Windows.
- Un fichier joint, tant que vous l’avez ouvert dans une autre application. La copie est ensuite supprimée.
- Les fichiers que vous enregistrez vous-même, avec « Enregistrer comme fichier… » par exemple.
- Le journal technique d’Acta. Il contient des messages techniques, pas vos textes.

Vos dossiers de travail sont à vous. Acta n’y écrit qu’un fichier, `.claude/settings.local.json`, pour le réglage de la mémoire et les règles de commit, et dit à git de le laisser de côté.

## Ce qui sort de cet ordinateur

**Ce que Claude Code lit va chez Anthropic.** Quand Claude Code travaille avec Acta, le résumé et les éléments qu’il consulte entrent dans sa conversation, comme les fichiers qu’il lit. Cela comprend votre nom, votre fonction et les contacts cités dans le travail. Les conditions de votre forfait Claude s’appliquent.

Pour garder quelque chose hors de portée de Claude Code, ne l’écrivez pas dans un projet sur lequel il travaille. Les valeurs des accès ne lui sont jamais données.

Les autres connexions sont dans [Réseaux et proxys](network.md#à-quoi-acta-se-connecte). Aucune ne transporte vos éléments. La recherche d’une mise à jour n’envoie rien qui vous identifie, vous ou votre installation.

## Votre voix

La dictée se fait sur votre ordinateur. Le son n’est jamais envoyé, ni enregistré.

## Sites web et liens

Acta ne charge pas les images du web présentes dans vos textes : ouvrir une note ne contacte personne. Un lien s’ouvre dans votre navigateur, seulement quand vous cliquez dessus.

## Tout supprimer

1. Dans Paramètres › Claude Code, choisissez « Retirer de Claude Code ».
2. Dans Paramètres › Données, choisissez « Réinitialiser Acta… ». Cochez les cases pour supprimer aussi les connexions et les modèles vocaux.
3. Désinstallez Acta. Sous Windows, utilisez la liste des applications installées du système. Pour macOS et Linux, voir la [page d’installation](https://github.com/Alegzandr/acta/blob/main/docs/install.md#uninstall) (en anglais).

Désinstaller seulement garde vos données : vous les retrouverez si vous réinstallez Acta.
