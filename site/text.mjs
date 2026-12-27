/**
 * What the site says besides the Guide, in both languages. The Guide's chapters come from `docs/guide`, what a film
 * shows from its captions: neither is written again here. Plain sentences, no promise that the app does not keep.
 */
export const REPO = "https://github.com/Alegzandr/acta";
const DOWNLOAD = `${REPO}/releases/latest/download`;

export const COMMANDS = {
  windows: `irm ${DOWNLOAD}/install.ps1 | iex`,
  unix: `curl -fsSL ${DOWNLOAD}/install.sh | sh`,
};
export const FILES = {
  windows: [["Acta-win-x64-Setup.exe", `${DOWNLOAD}/Acta-win-x64-Setup.exe`]],
  macos: [
    ["Acta-osx-arm64-Portable.zip", `${DOWNLOAD}/Acta-osx-arm64-Portable.zip`],
    ["Acta-osx-x64-Portable.zip", `${DOWNLOAD}/Acta-osx-x64-Portable.zip`],
  ],
  linux: [["Acta-linux-x64.AppImage", `${DOWNLOAD}/Acta-linux-x64.AppImage`]],
};

/** The chapters of the Guide by what one comes for, in the order they are read here. */
export const GROUPS = {
  start: ["getting-started", "records", "notes"],
  agent: ["claude-code", "knowledge", "transcripts-and-voice"],
  daily: ["people", "files-and-commits", "workbench"],
  data: ["vault", "data", "network", "privacy"],
};

export const TEXT = {
  en: {
    name: "English",
    skip: "Skip to the content",
    nav: {
      label: "Site",
      how: "How it works",
      features: "Features",
      privacy: "Security",
      faq: "FAQ",
      guide: "Docs",
      install: "Install",
      source: "Source code",
      language: "Français",
      theme: "Change theme",
    },
    copy: "Copy",
    copied: "Copied",
    film: {
      steps: "What the film shows",
      honest:
        "The app is the real one. The projects are made up, and what Claude Code answers is played back, so that the film stays short.",
      of: "Film",
      play: "Play",
      pause: "Pause",
      seek: "Position in the film",
      whole: "Full screen",
    },
    home: {
      title: "Acta, project tracker and memory for Claude Code",
      description:
        "A free desktop app that knows where each of your projects stands, and gives Claude Code the memory of it. For Windows, macOS and Linux. Your data stays with you.",
      h1: "A project tracker for you,<br>a memory for Claude Code",
      lead: "Acta keeps the state of each of your projects: topics, decisions, open questions, rules. You read it when you arrive, Claude Code reads it when it starts.",
      install: "Install Acta",
      see: "Read the documentation",
      facts: "Free and open source. Windows, macOS and Linux. No account.",
      tour: "Acta in half a minute",
      tourAbout:
        "A Monday morning in Acta: what waits for you, the state of a bug, a Claude Code session that starts knowing it, and the week of all your projects.",
      how: {
        title: "How it works",
        steps: [
          ["Add a project", "Choose the folder you work in. Acta does not change your files."],
          [
            "Connect Claude Code",
            "Acta shows what it will add to Claude Code’s settings and asks you first. One click undoes it.",
          ],
          [
            "Work as usual",
            "Claude Code reads the topic when it starts and writes down what it did. You read and correct it in Acta.",
          ],
        ],
      },
      features: {
        read: "Read the chapter",
        watch: "Watch the film, {n} s",
        list: [
          "Track your projects",
          "The topics and questions of all your projects in one list, the most urgent first.",
        ],
        session: [
          "Start Claude Code with the context",
          "A session starts with the state of the topic, its decisions and your rules. It then writes down what it did.",
        ],
        report: [
          "Prepare the client’s report",
          "Acta makes it from your topics. You choose what goes in, then save it in Word or PDF.",
        ],
      },
      others: {
        title: "Also in Acta",
        items: {
          notes: ["Notes", "Write now, sort later with Claude Code."],
          knowledge: ["Project rules", "Written once, read in every session."],
          people: ["Questions", "Who has to answer, and by when."],
          "transcripts-and-voice": ["Meetings", "A transcript becomes decisions and topics."],
          "files-and-commits": ["Files and commits", "Beside the work they belong to."],
          vault: ["Passwords and keys", "Encrypted, and never shown to an agent."],
        },
      },
      privacy: {
        title: "Security",
        items: [
          ["On your computer", "No account, no tracking, and no server that holds your notes."],
          [
            "Encrypted",
            "One encrypted database on your disk. On macOS the key is a file beside it: turn on disk encryption as well.",
          ],
          [
            "What leaves",
            "What the agent reads goes to Anthropic, or to OpenAI or Google if you turn on Codex or Gemini.",
          ],
        ],
        more: "Read what is stored, and where",
      },
      faq: {
        title: "Common questions",
        items: [
          [
            "Is Acta free?",
            "Yes. It is open source, under the MIT licence. Claude Code itself needs a Claude subscription.",
          ],
          [
            "How is this different from a CLAUDE.md file?",
            "CLAUDE.md holds the rules of a repository, and Claude Code keeps reading it. Acta adds what changes every day: where each piece of work stands, what was decided, who must answer. It gives a session only the part it needs, and shows you the same thing on a page.",
          ],
          [
            "Does it replace Jira or Linear?",
            "No. Those are for the team. Acta is for you: it keeps the detail of your own work, which nobody writes in a ticket.",
          ],
          [
            "Can I use it without Claude Code?",
            "You can read and change everything by hand, but Acta is made to work with it. Codex and Gemini work too, once you turn them on in the settings.",
          ],
          [
            "Does Claude Code have to run inside Acta?",
            "No. Acta has a terminal, but a session started in your own terminal, in a folder linked to a project, gets the same briefing and the same tools.",
          ],
          [
            "Why does Windows or macOS show a warning?",
            "Acta is not signed: a certificate costs money, and the project has no budget. The install commands avoid most warnings, and the install page explains the others.",
          ],
        ],
      },
      last: {
        title: "Install Acta",
        lead: "One command, no administrator rights. If you stop, your data stays yours: export it, or delete it.",
        more: "Other ways to install, and system warnings",
      },
    },
    guide: {
      title: "Guide",
      groups: { start: "Start", agent: "With Claude Code", daily: "Every day", data: "Your data" },
      heading: "Acta guide: how to use it with Claude Code",
      description:
        "The full documentation of Acta: projects and topics, notes, working with Claude Code, knowledge, questions, meetings, files, vault, backups and privacy.",
      lead: "Everything Acta does, chapter by chapter, with a short film where it helps. The same text is in the app: press",
      chapters: "Chapters",
      sections: "On this page",
      search: "Search the guide",
      none: "Nothing found",
      results: "{n} results",
      result: "1 result",
      next: "Next",
      previous: "Previous",
      edit: "Edit this page on GitHub",
      suffix: "Acta guide",
    },
    install: {
      title: "Install Acta on Windows, macOS or Linux",
      nav: "Install",
      description:
        "Install Acta in one command on Windows 10 and 11, macOS 13.5 or later, and Linux. No administrator rights. What to do if Windows or macOS shows a warning.",
      h1: "Install Acta",
      lead: "For you only, without administrator rights. The download is about 200 MB, and Acta opens when it is done. After that, it updates itself when it starts.",
      command: "Paste this in {where}:",
      file: "Or download the file with your browser:",
      warning: "If a warning appears",
      systems: {
        windows: {
          name: "Windows",
          needs: "Windows 10 or 11, 64-bit",
          where: "PowerShell",
          warnings: [
            "Acta is not signed, because a certificate costs money. The command above avoids most warnings.",
            "With the file, Windows may say “Windows protected your PC”. Choose **More info**, then **Run anyway**.",
            "If Smart App Control is on, it blocks every unsigned app, with no exception for one of them. Acta cannot run unless you turn it off in Windows Security, App & browser control. Think before you do: Windows may not let you turn it back on without a reset.",
          ],
        },
        macos: {
          name: "macOS",
          needs: "macOS 13.5 or later, Apple silicon or Intel",
          where: "Terminal",
          files: ["Apple silicon", "Intel"],
          warnings: [
            "Acta is not signed by an Apple developer account, because it costs money. The command above avoids the warning.",
            "With the file, macOS refuses to open Acta the first time. Try once, then open **System Settings**, **Privacy & Security**, and choose **Open Anyway**.",
          ],
        },
        linux: {
          name: "Linux",
          needs: "x86_64, glibc 2.35 or later (Ubuntu 22.04, Debian 12, Fedora 36 and later)",
          where: "a terminal",
          warnings: [
            "No warning is expected. A file downloaded by hand must first be made executable: `chmod +x Acta-linux-x64.AppImage`.",
          ],
        },
      },
      after: {
        title: "Then, three steps",
        steps: [
          "Choose the folder you work in, or only type the name of a project.",
          "Choose **Set up Claude Code**. Acta shows what will change and asks you first. One click undoes it.",
          "Write a first note, or start Claude Code and work as usual.",
        ],
        more: "Read Getting started",
      },
      more: {
        title: "More details",
        text: "Checksums, where the files go, a given version, updates and uninstalling are on the [detailed install page]({url}).",
      },
    },
    missing: {
      title: "Page not found",
      text: "This page does not exist, or has moved.",
      home: "Go to the first page",
    },
    footer: {
      licence: "MIT licence",
      issues: "Report a problem",
      changes: "What is new",
      not: "Acta is an independent project. It is not made or endorsed by Anthropic. Claude and Claude Code are trademarks of Anthropic.",
    },
  },

  fr: {
    name: "Français",
    skip: "Aller au contenu",
    nav: {
      label: "Site",
      how: "Fonctionnement",
      features: "Fonctions",
      privacy: "Sécurité",
      faq: "FAQ",
      guide: "Docs",
      install: "Installer",
      source: "Code source",
      language: "English",
      theme: "Changer de thème",
    },
    copy: "Copier",
    copied: "Copié",
    film: {
      steps: "Ce que montre la vidéo",
      honest:
        "L’application est la vraie. Les projets sont inventés, et les réponses de Claude Code sont rejouées, pour que la vidéo reste courte.",
      of: "Vidéo",
      play: "Lire",
      pause: "Pause",
      seek: "Position dans la vidéo",
      whole: "Plein écran",
    },
    home: {
      title: "Acta, suivi de projets et mémoire pour Claude Code",
      description:
        "Une application de bureau gratuite qui sait où en est chacun de vos projets et en donne la mémoire à Claude Code. Windows, macOS et Linux. Vos données restent chez vous.",
      h1: "Le suivi de vos projets,<br>la mémoire de Claude Code",
      lead: "Acta garde l’état de chacun de vos projets : sujets, décisions, questions en attente, règles. Vous le lisez en arrivant, Claude Code le lit en démarrant.",
      install: "Installer Acta",
      see: "Lire la documentation",
      facts: "Gratuit et open source. Windows, macOS et Linux. Aucun compte.",
      tour: "Acta en une demi-minute",
      tourAbout:
        "Un lundi matin dans Acta : ce qui vous attend, l’état d’un bug, une session Claude Code qui démarre en le connaissant, et la semaine de tous vos projets.",
      how: {
        title: "Fonctionnement",
        steps: [
          ["Ajouter un projet", "Choisissez le dossier où vous travaillez. Acta ne modifie pas vos fichiers."],
          [
            "Relier Claude Code",
            "Acta montre ce qu’il va ajouter aux réglages de Claude Code et demande votre accord. Un clic annule tout.",
          ],
          [
            "Travailler comme d’habitude",
            "Claude Code lit le sujet en démarrant et note ce qu’il a fait. Vous relisez et corrigez dans Acta.",
          ],
        ],
      },
      features: {
        read: "Lire le chapitre",
        watch: "Voir la vidéo, {n} s",
        list: [
          "Suivre ses projets",
          "Les sujets et les questions de tous vos projets dans une seule liste, le plus urgent en premier.",
        ],
        session: [
          "Lancer Claude Code avec le contexte",
          "Une session démarre avec l’état du sujet, ses décisions et vos règles. Elle note ensuite ce qu’elle a fait.",
        ],
        report: [
          "Préparer le compte rendu du client",
          "Acta le compose à partir de vos sujets. Vous choisissez ce qu’il contient, puis l’enregistrez en Word ou en PDF.",
        ],
      },
      others: {
        title: "Aussi dans Acta",
        items: {
          notes: ["Notes", "Écrire maintenant, classer plus tard avec Claude Code."],
          knowledge: ["Règles du projet", "Écrites une fois, lues à chaque session."],
          people: ["Questions", "Qui doit répondre, et pour quand."],
          "transcripts-and-voice": ["Réunions", "Une transcription devient des décisions et des sujets."],
          "files-and-commits": ["Fichiers et commits", "À côté du travail auquel ils appartiennent."],
          vault: ["Mots de passe et clés", "Chiffrés, et jamais montrés à un agent."],
        },
      },
      privacy: {
        title: "Sécurité",
        items: [
          ["Sur votre ordinateur", "Aucun compte, aucun suivi, aucun serveur qui garde vos notes."],
          [
            "Chiffré",
            "Une base de données chiffrée sur votre disque. Sous macOS, la clé est un fichier à côté : activez aussi le chiffrement du disque.",
          ],
          [
            "Ce qui sort",
            "Ce que lit l’agent va chez Anthropic, ou chez OpenAI ou Google si vous activez Codex ou Gemini.",
          ],
        ],
        more: "Lire ce qui est gardé, et où",
      },
      faq: {
        title: "Questions fréquentes",
        items: [
          [
            "Acta est-il gratuit ?",
            "Oui. Il est open source, sous licence MIT. Claude Code, lui, demande un abonnement Claude.",
          ],
          [
            "Quelle différence avec un fichier CLAUDE.md ?",
            "CLAUDE.md contient les règles d’un dépôt, et Claude Code continue de le lire. Acta ajoute ce qui change tous les jours : où en est chaque travail, ce qui a été décidé, qui doit répondre. Il ne donne à une session que la partie utile, et vous montre la même chose sur une page.",
          ],
          [
            "Est-ce que ça remplace Jira ou Linear ?",
            "Non. Ces outils servent à l’équipe. Acta est pour vous : il garde le détail de votre propre travail, que personne n’écrit dans un ticket.",
          ],
          [
            "Peut-on s’en servir sans Claude Code ?",
            "Tout peut se lire et se modifier à la main, mais Acta est fait pour travailler avec lui. Codex et Gemini fonctionnent aussi, une fois activés dans les paramètres.",
          ],
          [
            "Claude Code doit-il tourner dans Acta ?",
            "Non. Acta a un terminal, mais une session lancée dans le vôtre, dans un dossier rattaché à un projet, reçoit le même résumé et les mêmes outils.",
          ],
          [
            "Pourquoi Windows ou macOS affiche-t-il un avertissement ?",
            "Acta n’est pas signé : un certificat est payant, et le projet n’a pas de budget. Les commandes d’installation évitent la plupart des avertissements, et la page d’installation explique les autres.",
          ],
        ],
      },
      last: {
        title: "Installer Acta",
        lead: "Une commande, sans droits d’administrateur. Si vous arrêtez, vos données restent à vous : exportez-les, ou supprimez-les.",
        more: "Autres façons d’installer, et avertissements du système",
      },
    },
    guide: {
      title: "Guide",
      groups: { start: "Prise en main", agent: "Avec Claude Code", daily: "Au quotidien", data: "Vos données" },
      heading: "Guide d’Acta : travailler avec Claude Code",
      description:
        "La documentation complète d’Acta : projets et sujets, notes, travail avec Claude Code, connaissances, questions, réunions, fichiers, accès, sauvegardes et confidentialité.",
      lead: "Tout ce que fait Acta, chapitre par chapitre, avec une courte vidéo quand elle aide. Le même texte est dans l’application : appuyez sur",
      chapters: "Chapitres",
      sections: "Sur cette page",
      search: "Rechercher dans le guide",
      none: "Aucun résultat",
      results: "{n} résultats",
      result: "1 résultat",
      next: "Suivant",
      previous: "Précédent",
      edit: "Modifier cette page sur GitHub",
      suffix: "Guide d’Acta",
    },
    install: {
      title: "Installer Acta sur Windows, macOS ou Linux",
      nav: "Installer",
      description:
        "Installez Acta en une commande sur Windows 10 et 11, macOS 13.5 ou plus récent, et Linux. Sans droits d’administrateur. Que faire si un avertissement s’affiche.",
      h1: "Installer Acta",
      lead: "Pour vous seul, sans droits d’administrateur. Le téléchargement pèse environ 200 Mo, et Acta s’ouvre à la fin. Ensuite, il se met à jour tout seul à chaque lancement.",
      command: "Collez ceci dans {where} :",
      file: "Ou téléchargez le fichier avec votre navigateur :",
      warning: "Si un avertissement s’affiche",
      systems: {
        windows: {
          name: "Windows",
          needs: "Windows 10 ou 11, 64 bits",
          where: "PowerShell",
          warnings: [
            "Acta n’est pas signé, parce qu’un certificat est payant. La commande ci-dessus évite la plupart des avertissements.",
            "Avec le fichier, Windows peut afficher « Windows a protégé votre ordinateur ». Choisissez **Informations complémentaires**, puis **Exécuter quand même**.",
            "Si le Contrôle intelligent des applications est activé, il bloque toute application non signée, sans exception possible. Acta ne peut fonctionner que si vous le désactivez dans Sécurité Windows, Contrôle des applications et du navigateur. Réfléchissez avant : Windows peut refuser de le réactiver sans réinitialisation.",
          ],
        },
        macos: {
          name: "macOS",
          needs: "macOS 13.5 ou plus récent, puce Apple ou Intel",
          where: "le Terminal",
          files: ["Puce Apple", "Intel"],
          warnings: [
            "Acta n’est pas signé par un compte développeur Apple, parce qu’il est payant. La commande ci-dessus évite l’avertissement.",
            "Avec le fichier, macOS refuse d’ouvrir Acta la première fois. Essayez une fois, puis ouvrez **Réglages Système**, **Confidentialité et sécurité**, et choisissez **Ouvrir quand même**.",
          ],
        },
        linux: {
          name: "Linux",
          needs: "x86_64, glibc 2.35 ou plus récente (Ubuntu 22.04, Debian 12, Fedora 36 et suivantes)",
          where: "un terminal",
          warnings: [
            "Aucun avertissement n’est attendu. Un fichier téléchargé à la main doit d’abord être rendu exécutable : `chmod +x Acta-linux-x64.AppImage`.",
          ],
        },
      },
      after: {
        title: "Ensuite, trois étapes",
        steps: [
          "Choisissez le dossier où vous travaillez, ou tapez seulement le nom d’un projet.",
          "Choisissez **Configurer Claude Code**. Acta montre ce qui va changer et demande votre accord. Un clic annule tout.",
          "Écrivez une première note, ou lancez Claude Code et travaillez comme d’habitude.",
        ],
        more: "Lire Premiers pas",
      },
      more: {
        title: "Plus de détails",
        text: "Les sommes de contrôle, l’emplacement des fichiers, une version précise, les mises à jour et la désinstallation sont sur la [page d’installation détaillée]({url}), en anglais.",
      },
    },
    missing: {
      title: "Page introuvable",
      text: "Cette page n’existe pas, ou a changé d’adresse.",
      home: "Aller à la première page",
    },
    footer: {
      licence: "Licence MIT",
      issues: "Signaler un problème",
      changes: "Nouveautés",
      not: "Acta est un projet indépendant. Il n’est ni édité ni approuvé par Anthropic. Claude et Claude Code sont des marques d’Anthropic.",
    },
  },
};
