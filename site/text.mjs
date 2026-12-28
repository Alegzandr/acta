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

/** Sections that changed chapter since the site is online: an old address still leads to its text. */
export const MOVED = {
  en: {
    agent: {
      "in-your-own-terminal": "command-line#attach-a-folder",
      "without-a-project": "agent#start-a-session",
      "the-chat": "browser#the-chat",
      "the-agent-browser": "browser#the-agent-browser",
      "several-profiles": "browser#several-profiles",
      "chrome-extensions": "browser#chrome-extensions",
    },
    data: {
      "export-for-the-client": "clients#export-for-the-client",
      "at-the-end-of-a-mission": "clients#at-the-end-of-a-mission",
      "from-the-command-line": "command-line#back-up-and-import",
    },
    "getting-started": {
      "what-setup-changes-in-claude-code": "agent#what-setup-changes-in-claude-code",
      "what-setup-changes-in-codex-and-gemini": "agent#what-setup-changes-in-codex-and-gemini",
      "updates-of-claude-code": "agent#updates-of-claude-code",
    },
    people: { "the-same-person-twice": "people#a-person-appears-twice" },
  },
  fr: {
    agent: {
      "dans-votre-propre-terminal": "command-line#rattacher-un-dossier",
      "sans-projet": "agent#lancer-une-session",
      "le-chat": "browser#le-chat",
      "le-navigateur-de-lagent": "browser#le-navigateur-de-lagent",
      "plusieurs-profils": "browser#plusieurs-profils",
      "les-extensions-chrome": "browser#les-extensions-chrome",
    },
    data: {
      "exporter-pour-le-client": "clients#exporter-pour-le-client",
      "en-fin-de-mission": "clients#en-fin-de-mission",
      "en-ligne-de-commande": "command-line#sauvegarder-et-importer",
    },
    "getting-started": {
      "ce-qui-change-dans-claude-code": "agent#ce-que-change-la-configuration-dans-claude-code",
      "ce-qui-change-dans-codex-et-gemini": "agent#ce-que-change-la-configuration-dans-codex-et-gemini",
      "mises-à-jour-de-claude-code": "agent#mises-à-jour-de-claude-code",
    },
    people: { "deux-fois-la-même-personne": "people#une-personne-en-double" },
  },
};

/** Each in its own words: who looks for one must be able to read it. */
export const NAMES = { en: "English", fr: "Français" };

export const TEXT = {
  en: {
    skip: "Skip to the content",
    nav: {
      label: "Site",
      how: "How it works",
      features: "Features",
      privacy: "Security",
      faq: "FAQ",
      guide: "Docs",
      install: "Install",
      language: "Language",
      close: "Close",
      theme: "Change theme",
    },
    copy: "Copy",
    copied: "Copied",
    film: {
      steps: "What the film shows",
      honest: "The app is the real one. The projects are made up, and the agent’s answers are played back.",
      of: "Film",
      play: "Play",
      pause: "Pause",
      seek: "Position in the film",
      whole: "Full screen",
    },
    home: {
      title: "Acta, project tracker and memory for Claude Code, Codex and Gemini",
      description:
        "A free desktop app that knows where each of your projects stands, and gives Claude Code, Codex or Gemini the memory of it. For Windows, macOS and Linux.",
      h1: "A project tracker for you, <br>a memory for your coding agent",
      lead: "Acta keeps the state, the decisions and the questions of each project. You find them again, and so does Claude Code, Codex or Gemini.",
      install: "Install Acta",
      see: "Read the documentation",
      facts: "Free and open source, in alpha. Windows, macOS and Linux. No account.",
      tour: "Acta in half a minute",
      tourAbout:
        "A Monday morning in Acta: what waits for you, the state of a bug, an agent that starts knowing it, and the week of all your projects.",
      how: {
        title: "How it works",
        steps: [
          ["Add a project", "Choose the folder you work in."],
          ["Connect your agent", "Acta shows what changes, and asks you first."],
          ["Work as usual", "Your agent writes down what it did. You review it."],
        ],
      },
      features: {
        list: ["Track your projects", "All your projects in one list, the most urgent first."],
        session: [
          "Start your agent with the context",
          "It starts with the state of the topic, its decisions and your rules.",
        ],
        report: ["Prepare the client’s report", "Made from your topics, saved in Word or PDF."],
      },
      others: {
        title: "Also in Acta",
        items: {
          "transcripts-and-voice": ["Meetings", "From a transcript to decisions and topics."],
          "files-and-commits": ["Files and commits", "Beside the work they belong to."],
          notes: ["Notes", "Write now, sort later."],
          knowledge: ["Project rules", "Written once, read in every session."],
          people: ["Questions", "Who has to answer, and by when."],
          vault: ["Passwords", "Used by an agent only if you approve."],
        },
      },
      privacy: {
        title: "Security",
        items: [
          ["On your computer", "No account, no tracking, no server."],
          ["Encrypted", "One encrypted database. Turn on the encryption of your disk as well."],
          ["What leaves", "What your agent reads goes to its maker. Updates carry nothing of your projects."],
        ],
        more: "Read what is stored, and where",
      },
      faq: {
        title: "Common questions",
        items: [
          [
            "Is Acta free?",
            "Yes. It is open source, under the MIT licence. Your agent runs on your own subscription: Claude, ChatGPT or Google.",
          ],
          [
            "How is this different from CLAUDE.md or AGENTS.md?",
            "Those files hold the rules of a repository. Acta adds what changes every day: where the work stands, what was decided, who must answer.",
          ],
          ["Does it replace Jira or Linear?", "No. Those are for the team, Acta is for the detail of your own work."],
          [
            "Which agents does it work with?",
            "Claude Code, Codex and Gemini (Antigravity CLI). One is enough: the first screen asks which one you use. You can add the others later, and they share the same memory.",
          ],
          [
            "Does the agent have to run inside Acta?",
            "No. Once connected, it gets the same memory in your own terminal, in the folder of a project.",
          ],
          [
            "Why does Windows or macOS show a warning?",
            "Acta is free and does not pay for a signing certificate. The install commands avoid most warnings.",
          ],
        ],
      },
      last: {
        title: "Install Acta",
        lead: "One command, no administrator rights.",
        more: "Other ways to install, and system warnings",
      },
    },
    guide: {
      title: "Guide",
      groups: { start: "Start", daily: "Every day", further: "Going further", data: "Your data", help: "Help" },
      page: "Documentation",
      heading: "Acta documentation",
      description:
        "The full documentation of Acta: projects and topics, notes, working with Claude Code, Codex and Gemini, knowledge, questions, meetings, files, vault, backups and privacy.",
      lead: "Everything Acta does, chapter by chapter, with a short film where it helps. The same text is in the app: press",
      chapters: "Chapters",
      sections: "On this page",
      search: "Search the guide",
      find: "Search",
      none: "Nothing found",
      results: "{n} results",
      result: "1 result",
      next: "Next",
      previous: "Previous",
      edit: "Edit this page on GitHub",
    },
    install: {
      title: "Install on Windows, macOS or Linux",
      nav: "Install",
      description:
        "Install Acta in one command on Windows 10 and 11, macOS 13.5 or later, and Linux. No administrator rights. What to do if Windows or macOS shows a warning.",
      h1: "Install Acta",
      lead: "For you only, without administrator rights. The download is about 180 MB, and Acta opens when it is done. After that, it updates itself when it starts.",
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
            "The AppImage needs FUSE (`fusermount3`), and GTK 3 and NSS, which most desktops have.",
          ],
        },
      },
      after: {
        title: "Then, three steps",
        steps: [
          "Say which agent you use, then choose the folder you work in, or only type the name of a project.",
          "Install your agent from the first screen if it is missing, and sign in to it. Then choose **Set up**, with its name. Acta shows what will change and asks you first. You can undo it in the settings.",
          "Write a first note, or start your agent and work as usual.",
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
      home: "Back to the home page",
    },
    footer: {
      licence: "MIT licence",
      issues: "Report a problem",
      changes: "What is new",
      not: "Acta is an independent project. It is not made or endorsed by Anthropic, OpenAI or Google. Claude is a trademark of Anthropic, Codex and ChatGPT of OpenAI, Gemini of Google.",
    },
  },

  fr: {
    skip: "Aller au contenu",
    nav: {
      label: "Site",
      how: "Fonctionnement",
      features: "Fonctionnalités",
      privacy: "Sécurité",
      faq: "FAQ",
      guide: "Docs",
      install: "Installer",
      language: "Langue",
      close: "Fermer",
      theme: "Changer de thème",
    },
    copy: "Copier",
    copied: "Copié",
    film: {
      steps: "Ce que montre la vidéo",
      honest: "L’application est la vraie. Les projets sont inventés, et les réponses de l’agent sont rejouées.",
      of: "Vidéo",
      play: "Lire",
      pause: "Pause",
      seek: "Position dans la vidéo",
      whole: "Plein écran",
    },
    home: {
      title: "Acta, suivi de projets et mémoire pour Claude Code, Codex et Gemini",
      description:
        "Une application gratuite qui sait où en est chacun de vos projets et en donne la mémoire à Claude Code, Codex ou Gemini. Windows, macOS et Linux.",
      h1: "Le suivi de vos projets, <br>la mémoire de votre agent",
      lead: "Acta garde l’état, les décisions et les questions de chaque projet. Vous les retrouvez, et Claude Code, Codex ou Gemini aussi.",
      install: "Installer Acta",
      see: "Lire la documentation",
      facts: "Gratuit et open source, en version alpha. Windows, macOS et Linux. Aucun compte.",
      tour: "Acta en une demi-minute",
      tourAbout:
        "Un lundi matin dans Acta : ce qui vous attend, l’état d’un bug, un agent qui démarre en le connaissant, et la semaine de tous vos projets.",
      how: {
        title: "Fonctionnement",
        steps: [
          ["Ajouter un projet", "Choisissez le dossier où vous travaillez."],
          ["Relier votre agent", "Acta montre ce qui change, et demande votre accord."],
          ["Travailler comme d’habitude", "Votre agent note ce qu’il a fait. Vous relisez."],
        ],
      },
      features: {
        list: ["Suivre ses projets", "Tous vos projets dans une seule liste, le plus urgent en premier."],
        session: [
          "Lancer votre agent avec le contexte",
          "Il démarre avec l’état du sujet, ses décisions et vos règles.",
        ],
        report: ["Préparer le compte rendu du client", "Composé à partir de vos sujets, enregistré en Word ou en PDF."],
      },
      others: {
        title: "Aussi dans Acta",
        items: {
          "transcripts-and-voice": ["Réunions", "D’une transcription à des décisions et des sujets."],
          "files-and-commits": ["Fichiers et commits", "À côté du travail auquel ils appartiennent."],
          notes: ["Notes", "Écrire maintenant, classer plus tard."],
          knowledge: ["Règles du projet", "Écrites une fois, lues à chaque session."],
          people: ["Questions", "Qui doit répondre, et pour quand."],
          vault: ["Mots de passe", "Utilisés par un agent seulement si vous l’approuvez."],
        },
      },
      privacy: {
        title: "Sécurité",
        items: [
          ["Sur votre ordinateur", "Aucun compte, aucun suivi, aucun serveur."],
          ["Chiffré", "Une base de données chiffrée. Activez aussi le chiffrement de votre disque."],
          [
            "Ce qui sort",
            "Ce que lit votre agent va chez son éditeur. Les mises à jour ne transmettent rien de vos projets.",
          ],
        ],
        more: "Lire ce qui est gardé, et où",
      },
      faq: {
        title: "Questions fréquentes",
        items: [
          [
            "Acta est-il gratuit ?",
            "Oui. Il est open source, sous licence MIT. Votre agent fonctionne avec votre propre abonnement : Claude, ChatGPT ou Google.",
          ],
          [
            "Quelle différence avec CLAUDE.md ou AGENTS.md ?",
            "Ces fichiers contiennent les règles d’un dépôt. Acta ajoute ce qui change tous les jours : où en est le travail, ce qui a été décidé, qui doit répondre.",
          ],
          [
            "Est-ce que ça remplace Jira ou Linear ?",
            "Non. Ces outils servent à l’équipe, Acta au détail de votre propre travail.",
          ],
          [
            "Avec quels agents fonctionne-t-il ?",
            "Claude Code, Codex et Gemini (Antigravity CLI). Un seul suffit : le premier écran demande lequel vous utilisez. Vous pouvez ajouter les autres plus tard, ils partagent la même mémoire.",
          ],
          [
            "L’agent doit-il tourner dans Acta ?",
            "Non. Une fois relié, il a la même mémoire dans votre propre terminal, dans le dossier d’un projet.",
          ],
          [
            "Pourquoi Windows ou macOS affiche-t-il un avertissement ?",
            "Acta est gratuit et ne paie pas de certificat de signature. Les commandes d’installation évitent la plupart des avertissements.",
          ],
        ],
      },
      last: {
        title: "Installer Acta",
        lead: "Une commande, sans droits d’administrateur.",
        more: "Autres façons d’installer, et avertissements du système",
      },
    },
    guide: {
      title: "Guide",
      groups: {
        ...{ start: "Prise en main", daily: "Au quotidien", further: "Aller plus loin", data: "Vos données" },
        help: "Aide",
      },
      page: "Toute la documentation",
      heading: "Documentation d’Acta",
      description:
        "La documentation complète d’Acta : projets et sujets, notes, travail avec Claude Code, Codex ou Gemini, questions, réunions, fichiers, sauvegardes et confidentialité.",
      lead: "Tout ce que fait Acta, chapitre par chapitre, avec une courte vidéo quand elle aide. Le même texte est dans l’application : appuyez sur",
      chapters: "Chapitres",
      sections: "Sur cette page",
      search: "Rechercher dans le guide",
      find: "Rechercher",
      none: "Aucun résultat",
      results: "{n} résultats",
      result: "1 résultat",
      next: "Suivant",
      previous: "Précédent",
      edit: "Modifier cette page sur GitHub",
    },
    install: {
      title: "Installer sur Windows, macOS ou Linux",
      nav: "Installer",
      description:
        "Installez Acta en une commande sur Windows 10 et 11, macOS 13.5 ou plus récent, et Linux. Sans droits d’administrateur. Que faire si un avertissement s’affiche.",
      h1: "Installer Acta",
      lead: "Pour vous seul, sans droits d’administrateur. Le téléchargement pèse environ 180 Mo, et Acta s’ouvre à la fin. Ensuite, il se met à jour tout seul à chaque lancement.",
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
            "L’AppImage a besoin de FUSE (`fusermount3`), et de GTK 3 et NSS, présents sur la plupart des bureaux.",
          ],
        },
      },
      after: {
        title: "Ensuite, trois étapes",
        steps: [
          "Dites quel agent vous utilisez, puis choisissez le dossier où vous travaillez, ou tapez seulement le nom d’un projet.",
          "Installez votre agent depuis le premier écran s’il manque, et connectez-vous-y. Choisissez ensuite **Configurer**, suivi de son nom. Acta montre ce qui va changer et demande votre accord. Vous pourrez tout annuler dans les paramètres.",
          "Écrivez une première note, ou lancez votre agent et travaillez comme d’habitude.",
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
      home: "Retour à l’accueil",
    },
    footer: {
      licence: "Licence MIT",
      issues: "Signaler un problème",
      changes: "Nouveautés",
      not: "Acta est un projet indépendant. Il n’est ni édité ni approuvé par Anthropic, OpenAI ou Google. Claude est une marque d’Anthropic, Codex et ChatGPT d’OpenAI, Gemini de Google.",
    },
  },
};
