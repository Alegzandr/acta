# Réseaux et proxys

Acta fonctionne hors ligne. Il n’utilise Internet que pour quelques tâches. Ce chapitre dit lesquelles, et ce qui se passe derrière le proxy d’une entreprise.

## À quoi Acta se connecte

| Quand | Où |
|---|---|
| À chaque lancement, pour chercher une mise à jour et la télécharger | `github.com`, puis `release-assets.githubusercontent.com` |
| À chaque lancement, pour mettre à jour Claude Code, si vous l’utilisez | [Les adresses dont Claude Code a besoin](https://code.claude.com/docs/en/network-config) (en anglais), ou celles de winget ou de Homebrew si vous l’avez installé ainsi |
| Quand vous téléchargez un modèle de dictée | `huggingface.co`, puis un hôte de `hf.co`, comme `us.aws.cdn.hf.co` |
| Quand vous faites un pull, un fetch ou un push | Votre dépôt distant, par git |
| Quand vous installez un outil depuis « Prêt pour votre agent » | L’adresse de la commande qu’Acta affiche : `claude.ai` pour Claude Code, winget, Homebrew ou les paquets de votre système Linux, Apple pour Git sous macOS |
| Quand vous permettez à votre agent d’appeler un service avec un [accès](vault.md#votre-agent-et-les-accès) | Les hôtes que vous avez indiqués dans cet accès |

GitHub et Hugging Face choisissent le second hôte, où se trouve le fichier lui-même. Ils peuvent en changer, et il peut différer d’un pays à l’autre. Ceux-ci ont été constatés en décembre 2026.

Votre agent, le chat et le navigateur de l’agent se connectent par eux-mêmes : l’agent et le chat à leur fournisseur, comme Anthropic pour Claude Code, le navigateur aux pages qu’il ouvre. Avec des extensions, Acta demande les nouvelles versions au Chrome Web Store (`clients2.google.com`, puis l’hôte qu’il indique), une fois par jour au plus.

Sans connexion, tout le reste fonctionne : vos projets, les notes, les connaissances, la recherche et la dictée.

<!-- only with: codex gemini -->
### Avec Codex ou Gemini

Codex et le chat de ChatGPT se connectent à OpenAI : `chatgpt.com` pour travailler et `auth.openai.com` pour la connexion au compte. Gemini se connecte à Google : `cloudcode-pa.googleapis.com` pour travailler et `accounts.google.com` pour la connexion au compte. Ces programmes peuvent utiliser d’autres hôtes des mêmes sociétés : demandez à votre service informatique de regarder ce que le proxy a refusé après un premier essai. Pour les installer, Acta utilise `chatgpt.com` pour Codex et `antigravity.google` pour Gemini. Après le travail d’une session Codex, Acta demande à Codex la part de votre forfait déjà utilisée, et Codex la demande à OpenAI.

## Derrière un proxy

Le plus souvent, il n’y a rien à faire. Chaque partie trouve le proxy à sa façon :

| Partie | Comment |
|---|---|
| Mises à jour et modèles de dictée | Paramètres › Réseau. Par défaut, le proxy du système. |
| Votre agent dans le terminal d’Acta | Le même proxy, qu’Acta lui donne |
| Chat et navigateur de l’agent | Les réglages de proxy du système |
| Pull, fetch et push | Les réglages de git |

Paramètres › Réseau propose trois choix :

- **Système** : le proxy des variables `HTTPS_PROXY`, `ALL_PROXY` et `NO_PROXY` si elles sont définies, sinon celui des réglages de votre système. Un fichier PAC fonctionne sous Windows et macOS. Sous Linux, Acta lit le proxy manuel de GNOME, pas son fichier PAC.
- **Aucun** : Acta se connecte directement.
- **Manuel** : l’adresse que vous saisissez, les hôtes à joindre sans elle, et un nom d’utilisateur si votre proxy en demande un.

La ligne sous le choix dit ce qui s’applique maintenant. Un changement s’applique tout de suite, sans redémarrer.

Le mot de passe d’un proxy manuel est gardé dans [les accès](vault.md), dans un accès nommé « Proxy » que votre agent ne peut pas utiliser. Tant que les accès sont verrouillés, Acta ne s’identifie pas auprès du proxy. Acta cherche les mises à jour au lancement, avant que vous puissiez ouvrir les accès : derrière un proxy qui demande toujours un mot de passe, mettez à jour depuis la [page des versions](https://github.com/Alegzandr/acta/releases).

Si l’environnement de votre compte définit déjà un proxy, dans `HTTPS_PROXY`, `HTTP_PROXY` ou `ALL_PROXY`, Acta le transmet tel quel à votre agent. N’y écrivez pas de mot de passe : tout programme que vous lancez peut le lire.

Votre agent dans le terminal ne reçoit jamais ce nom d’utilisateur ni ce mot de passe. Derrière un proxy qui les demande, il ne fonctionne que si votre service informatique le laisse passer. Pour Claude Code, voir [sa documentation](https://code.claude.com/docs/en/network-config) (en anglais).

Un proxy qui n’accepte que la connexion Windows (NTLM ou Kerberos) ne fonctionne pas encore pour les mises à jour et les modèles.

## Quand votre entreprise inspecte le trafic

Certaines entreprises ouvrent le trafic chiffré avec leur propre certificat. Acta accepte les certificats que votre système accepte : les mises à jour et les modèles fonctionnent donc dès que votre service informatique a installé ce certificat sur votre ordinateur.

Claude Code dans le terminal d’Acta les accepte aussi. Pour les sessions que vous lancez dans un autre terminal, Paramètres › Réseau affiche les lignes à ajouter à votre environnement.

> [!CAUTION]
> N’ajoutez pas de mot de passe à ces lignes. Tous les programmes que vous lancez peuvent lire les variables d’environnement.

<!-- only with: codex -->
### Un certificat pour Codex

Si Codex refuse la connexion à cause d’un certificat, demandez celui-ci à votre service informatique sous la forme d’un fichier `.pem`, indiquez son chemin dans la variable `CODEX_CA_CERTIFICATE` de l’environnement de votre compte, puis redémarrez Acta. Si elle n’est pas définie, Codex lit `SSL_CERT_FILE`. Voir [sa documentation](https://learn.chatgpt.com/docs/config-file/environment-variables.md) (en anglais).

## Tester la connexion

Dans Paramètres › Réseau, « Tester la connexion » essaie les adresses dont Acta a besoin : les mises à jour, les modèles de dictée et le fournisseur de votre agent. Chaque ligne dit « Connecté », ou pourquoi la connexion a échoué. Quand un certificat n’est pas reconnu, la ligne nomme qui l’a émis : c’est ce que votre service informatique vous demandera.

## Quand quelque chose échoue

- **Une mise à jour n’arrive pas.** Acta s’ouvre comme d’habitude et réessaie au lancement suivant. Votre version est dans Paramètres › À propos : comparez-la à la dernière de la [page des versions](https://github.com/Alegzandr/acta/releases). Vous pouvez y télécharger le programme d’installation et le lancer.
- **Un modèle ne se télécharge pas.** Réessayez : le téléchargement reprend où il s’est arrêté. Si le message parle du réseau, testez la connexion.
- **Votre agent ne répond pas.** Son propre message est dans le terminal.
