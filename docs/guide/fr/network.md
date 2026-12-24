# Réseaux et proxys

Acta fonctionne hors ligne. Il n’utilise Internet que pour quelques tâches. Ce chapitre dit lesquelles, et ce qui se passe derrière le proxy d’une entreprise.

## À quoi Acta se connecte

| Quand | Où |
|---|---|
| À chaque lancement, pour chercher une mise à jour et la télécharger | `github.com`, puis `release-assets.githubusercontent.com` |
| Quand vous téléchargez un modèle de dictée | `huggingface.co`, puis un hôte de `hf.co`, comme `us.aws.cdn.hf.co` |
| Quand vous faites un pull, un fetch ou un push | Votre dépôt distant, par git |
| Quand vous installez un outil depuis « Prêt pour Claude Code » | L’adresse de la commande qu’Acta affiche |

GitHub et Hugging Face choisissent le second hôte, où se trouve le fichier lui-même. Ils peuvent en changer, et il peut différer d’un pays à l’autre. Ceux-ci ont été constatés en décembre 2026.

Claude Code, le chat et le navigateur de l’agent se connectent par eux-mêmes : Claude Code et le chat à Anthropic, le navigateur de l’agent aux pages qu’il ouvre.

Sans connexion, tout le reste fonctionne : vos projets, les notes, les connaissances, la recherche et la dictée.

## Derrière un proxy

Acta n’a pas de réglage de proxy. Chaque partie trouve le proxy à sa façon :

| Partie | Comment |
|---|---|
| Mises à jour et modèles de dictée | Les variables d’environnement `HTTPS_PROXY`, `ALL_PROXY` et `NO_PROXY` |
| Chat et navigateur de l’agent (Windows) | Les réglages de proxy du système |
| Claude Code | Les variables de son environnement. Voir [sa documentation](https://code.claude.com/docs/en/network-config) (en anglais). |
| Pull, fetch et push | Les réglages de git |

Si votre proxy n’est indiqué que dans les réglages du système, les mises à jour d’Acta et les téléchargements de modèles ne le voient donc pas. Sous Windows, définissez la variable pour votre compte dans PowerShell, puis redémarrez Acta :

```powershell
[Environment]::SetEnvironmentVariable("HTTPS_PROXY", "http://proxy.example.com:8080", "User")
```

Sous macOS et Linux, la variable doit être définie dans l’environnement d’où Acta est lancé.

> [!CAUTION]
> Ne mettez pas de mot de passe dans cette adresse. Tous les programmes que vous lancez peuvent lire les variables d’environnement.

Un proxy qui demande une connexion Windows (NTLM ou Kerberos) ne fonctionne pas pour les mises à jour et les modèles.

## Quand votre entreprise inspecte le trafic

Certaines entreprises ouvrent le trafic chiffré avec leur propre certificat. Les mises à jour d’Acta et les téléchargements de modèles n’acceptent que les certificats publics : ils y échouent. Le reste d’Acta fonctionne.

Pour mettre à jour à la main, téléchargez le programme d’installation depuis la [page des versions](https://github.com/Alegzandr/acta/releases) avec votre navigateur, et lancez-le.

## Quand quelque chose échoue

- **Une mise à jour n’arrive pas.** Acta s’ouvre comme d’habitude et réessaie au lancement suivant. Votre version est dans Paramètres › À propos : comparez-la à la dernière de la page des versions.
- **Un modèle ne se télécharge pas.** Réessayez : le téléchargement reprend où il s’est arrêté.
- **Claude Code ne répond pas.** Son propre message est dans le terminal.
