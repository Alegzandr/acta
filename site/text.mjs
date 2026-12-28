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
      h1: "Pick up every project where it was, <br>without briefing your AI agent again",
      lead: "Acta is a desktop app for people who run several projects with Claude Code, Codex or Gemini. It remembers where each piece of work stands, what was decided, and who owes you an answer. Your agent gets the summary before it starts, then writes down what it did.",
      install: "Install Acta",
      see: "Read the documentation",
      facts: "Free and open source, in alpha. Windows, macOS and Linux. No account.",
      tour: "Acta in half a minute",
      tourAbout:
        "A Monday morning in Acta: what waits for you, the state of a bug, an agent that starts knowing it, and the week of all your projects.",
      why: {
        title: "The same request, without and with Acta",
        items: {
          without: [
            "Without Acta",
            "A new session may know your rules, not where the work stands. You explain it again.",
          ],
          with: ["With Acta", "It knows where you were and what you decided. It gets to work."],
        },
        beside:
          "Keep Jira, Linear or Azure DevOps for the team, and CLAUDE.md or AGENTS.md for the rules of the code. Acta holds the rest: where you are, why, and who you are waiting for.",
      },
      how: {
        title: "How it works",
        steps: [
          ["Create a project", "Choose the folder you work in, or just type a name."],
          ["Connect your agent", "Acta shows what it will change in your agent’s settings, and waits for your yes."],
          [
            "Work as usual",
            "In Acta or in your own terminal. Your agent reads the project, then writes down what it did.",
          ],
        ],
      },
      features: {
        session: [
          "Your agent keeps the log",
          "As it works, it updates the state of the topic and writes down what was done and decided. You can correct it.",
        ],
        list: [
          "You see what needs you",
          "What is late, what is coming, and who has to answer you, across all your projects.",
        ],
        report: [
          "The client’s report comes from it",
          "Status, decisions and open questions, in Word or PDF. You untick what the client must not read.",
        ],
      },
      others: {
        title: "Also in Acta",
        items: {
          "transcripts-and-voice": [
            "Meetings",
            "Paste the transcript from Teams, Meet or Zoom. Your agent takes out the decisions, the questions and what is left to do.",
          ],
          "files-and-commits": [
            "Files and commits",
            "The files of the project and what changed in them, beside your topics.",
          ],
          notes: ["Notes", "One line during a call. Your agent files it later, after your yes."],
          knowledge: ["Project rules", "Written once, at hand in every session of the project."],
          people: ["Questions", "Who has to answer you, and by when."],
          vault: ["Passwords", "Encrypted. An agent uses one only if you approve."],
        },
      },
      privacy: {
        title: "Security",
        items: [
          ["On your computer", "No account, no tracking, no server."],
          ["Encrypted", "One encrypted database. Turn on the encryption of your disk as well."],
          [
            "What leaves",
            "What your agent reads, in Acta too, goes to Anthropic, OpenAI or Google. Updates carry nothing of your projects.",
          ],
        ],
        more: "Read what is stored, and where",
      },
      faq: {
        title: "Common questions",
        items: [
          [
            "Do I have to fill it in by hand?",
            "No. You write a line when something comes up, and your agent files it after your yes. It writes down its own work as it goes. For a project that already exists, it reads the folder and your notes, then suggests an outline: topics, questions, contacts. You approve it before anything of it is written.",
          ],
          [
            "Are my clients kept apart?",
            "Yes, with one project for each. Acta’s tools give your agent only the project it works in, and the contacts and vault entries you chose to share with all. It never sees the passwords themselves in the vault. Two limits to know: a command you allow can open other folders, and the agent browser shares its sign-ins unless you make a profile for each client.",
          ],
          [
            "Is it useful if I do not write code?",
            "Yes. Your agent also files notes, reads meetings and writes documents. A project does not need a folder.",
          ],
          [
            "I already have Jira, Linear or Azure DevOps. Why Acta?",
            "Keep them: they are for the team. Acta is for you alone, for what does not fit in a ticket: where you were, why you chose this, who you are waiting for. The two are not synchronised.",
          ],
          [
            "How is this different from CLAUDE.md or AGENTS.md?",
            "Those files hold the rules of a repository, and you maintain them. Acta adds what changes every day: where the work stands, what was decided, who must answer. Your agent keeps it up to date.",
          ],
          [
            "What does Acta change on my computer?",
            "It adds a plugin to your agent. In Claude Code, it also adds permissions and a status line to the settings, and turns off Claude Code’s own memory in the folders of the open project. Acta shows the list first, and you can take it all back. In your folders, it writes only one settings file for Claude Code, which git ignores. It also keeps Claude Code up to date, unless you turn that off.",
          ],
          [
            "Which agents does it work with?",
            "Claude Code, Codex and Gemini (Antigravity CLI). One is enough: the first screen asks which one you use. You can add the others later, and they share the same memory.",
          ],
          [
            "Is Acta free?",
            "Yes. It is open source, under the MIT licence. Your agent runs on your own subscription: Claude, ChatGPT or Google.",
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
        more: "Download the file instead, or read about system warnings",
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
      h1: "Reprenez chaque projet là où il en était, <br>sans tout réexpliquer à votre agent IA",
      lead: "Acta est une application de bureau pour ceux qui mènent plusieurs projets avec Claude Code, Codex ou Gemini. Elle retient où en est chaque travail, ce qui a été décidé et qui vous doit une réponse. Votre agent en reçoit le résumé avant de commencer, puis y note ce qu’il a fait.",
      install: "Installer Acta",
      see: "Lire la documentation",
      facts: "Gratuit et open source, en version alpha. Windows, macOS et Linux. Aucun compte.",
      tour: "Acta en une demi-minute",
      tourAbout:
        "Un lundi matin dans Acta : ce qui vous attend, l’état d’un bug, un agent qui démarre en le connaissant, et la semaine de tous vos projets.",
      why: {
        title: "La même demande, sans et avec Acta",
        items: {
          without: [
            "Sans Acta",
            "Une nouvelle session connaît peut-être vos règles, pas où en est le travail. Vous le réexpliquez.",
          ],
          with: ["Avec Acta", "Il sait où vous en étiez et ce que vous avez décidé. Il se met au travail."],
        },
        beside:
          "Gardez Jira, Linear ou Azure DevOps pour l’équipe, et CLAUDE.md ou AGENTS.md pour les règles du code. Acta garde le reste : où vous en êtes, pourquoi, et de qui vous attendez une réponse.",
      },
      how: {
        title: "Fonctionnement",
        steps: [
          ["Créer un projet", "Choisissez le dossier où vous travaillez, ou tapez seulement un nom."],
          [
            "Relier votre agent",
            "Acta montre ce qu’il va changer dans les réglages de votre agent, et attend votre accord.",
          ],
          [
            "Travailler comme d’habitude",
            "Dans Acta ou dans votre terminal. Votre agent lit le projet, puis note ce qu’il a fait.",
          ],
        ],
      },
      features: {
        session: [
          "Votre agent tient le journal",
          "En travaillant, il met à jour l’état du sujet et note ce qui a été fait et décidé. Vous pouvez le corriger.",
        ],
        list: [
          "Vous voyez ce qui vous attend",
          "Ce qui est en retard, ce qui arrive et qui doit vous répondre, tous projets confondus.",
        ],
        report: [
          "Le compte rendu du client en découle",
          "Avancement, décisions et questions ouvertes, en Word ou en PDF. Vous décochez ce que le client ne doit pas lire.",
        ],
      },
      others: {
        title: "Aussi dans Acta",
        items: {
          "transcripts-and-voice": [
            "Réunions",
            "Collez la transcription de Teams, Meet ou Zoom. Votre agent en tire les décisions, les questions et ce qui reste à faire.",
          ],
          "files-and-commits": [
            "Fichiers et commits",
            "Les fichiers du projet et ce qui y a changé, à côté de vos sujets.",
          ],
          notes: ["Notes", "Une ligne pendant un appel. Votre agent la classe plus tard, avec votre accord."],
          knowledge: ["Règles du projet", "Écrites une fois, à portée de votre agent dans chaque session du projet."],
          people: ["Questions", "Qui doit vous répondre, et pour quand."],
          vault: ["Mots de passe", "Chiffrés. Un agent n’en utilise un que si vous l’approuvez."],
        },
      },
      privacy: {
        title: "Sécurité",
        items: [
          ["Sur votre ordinateur", "Aucun compte, aucun suivi, aucun serveur."],
          ["Chiffré", "Une base de données chiffrée. Activez aussi le chiffrement de votre disque."],
          [
            "Ce qui sort",
            "Ce que lit votre agent, y compris dans Acta, va chez Anthropic, OpenAI ou Google. Les mises à jour ne transmettent rien de vos projets.",
          ],
        ],
        more: "Lire ce qui est gardé, et où",
      },
      faq: {
        title: "Questions fréquentes",
        items: [
          [
            "Faut-il tout remplir à la main ?",
            "Non. Vous écrivez une ligne quand quelque chose arrive, et votre agent la classe après votre accord. Il note lui-même son travail au fur et à mesure. Pour un projet qui existe déjà, il lit le dossier et vos notes, puis propose un plan : sujets, questions, contacts. Rien de ce plan n’est écrit sans votre accord.",
          ],
          [
            "Mes clients sont-ils séparés ?",
            "Oui, avec un projet pour chacun. Les outils d’Acta ne donnent à votre agent que le projet où il travaille, et les contacts et entrées du coffre que vous avez choisi de partager avec tous. Il ne voit jamais les mots de passe eux-mêmes dans le coffre. Deux limites à connaître : une commande que vous autorisez peut ouvrir d’autres dossiers, et le navigateur de l’agent partage ses connexions, sauf si vous créez un profil par client.",
          ],
          [
            "Est-ce utile si je ne code pas ?",
            "Oui. Votre agent classe aussi des notes, lit des réunions et rédige des documents. Un projet peut se passer de dossier.",
          ],
          [
            "J’ai déjà Jira, Linear ou Azure DevOps. Pourquoi Acta ?",
            "Gardez-les : ils servent à l’équipe. Acta est pour vous seul, pour ce qui n’entre pas dans un ticket : où vous en étiez, pourquoi ce choix, de qui vous attendez une réponse. Les deux ne sont pas synchronisés.",
          ],
          [
            "Quelle différence avec CLAUDE.md ou AGENTS.md ?",
            "Ces fichiers contiennent les règles d’un dépôt, et c’est vous qui les entretenez. Acta ajoute ce qui change tous les jours : où en est le travail, ce qui a été décidé, qui doit répondre. Votre agent le tient à jour.",
          ],
          [
            "Qu’est-ce qu’Acta change sur mon ordinateur ?",
            "Il ajoute un plugin à votre agent. Dans Claude Code, il ajoute aussi des autorisations et une ligne d’état aux réglages, et désactive la mémoire propre à Claude Code dans les dossiers du projet ouvert. Acta montre d’abord la liste, et vous pouvez tout annuler. Dans vos dossiers, il n’écrit qu’un fichier de réglages pour Claude Code, ignoré par git. Il tient aussi Claude Code à jour, sauf si vous désactivez cette option.",
          ],
          [
            "Avec quels agents fonctionne-t-il ?",
            "Claude Code, Codex et Gemini (Antigravity CLI). Un seul suffit : le premier écran demande lequel vous utilisez. Vous pouvez ajouter les autres plus tard, ils partagent la même mémoire.",
          ],
          [
            "Acta est-il gratuit ?",
            "Oui. Il est open source, sous licence MIT. Votre agent fonctionne avec votre propre abonnement : Claude, ChatGPT ou Google.",
          ],
          [
            "Pourquoi Windows ou macOS affiche-t-il un avertissement ?",
            "Acta est gratuit et ne paie pas de certificat de signature. Les commandes d’installation évitent la plupart des avertissements.",
          ],
        ],
      },
      last: {
        title: "Installer Acta",
        lead: "Une commande, sans droits d’administrateur.",
        more: "Télécharger plutôt le fichier, ou lire les avertissements du système",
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
