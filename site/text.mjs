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

/**
 * What Claude Code receives when it starts on the topic of the films: the real one, for the data of `film/demo.ts`.
 * It is in English for everyone.
 */
export const BRIEFING = `Acta briefing (project tracker and memory; see the acta:using-acta skill).
Commits here: only when the user asks.
[acta data 04a50af9]
T-1 502 errors at each deploy · active · high priority · due 12-31 (4d) · report to Marie Laurent (Tech lead, Verdier) · E-1 Deployments (1/4 done) · focus
State (12-26, claude): Fixed on staging. Next: let the old pods finish their requests before they stop.
Questions 1 open:
Q-1 Marie Laurent · by tomorrow · Which evening can we deploy to production?
#4 12-26 progress claude  The probe is in \`src/ready.ts\`. No request lost on 20 deploys in staging.
#3 12-25 decision human  A readiness probe of its own, \`/ready\`, waits for the database. \`/health\` is for restarts only.
#2 12-25 discussion human  Marie: the partners see these errors. No deploy in the afternoon until it is fixed.
4 entries · knowledge in scope: 1 document, 3 memories · inbox 2
Folders: work in orders-platform (active).
User: Alexandre, Cloud consultant
Recent memories: K-1 Staging has one pod, not three · K-3 Never run terraform apply by hand · K-2? Staging sleeps at night
[end acta data 04a50af9]
1 memory to check (kb shows why).`;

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
      features: "Features",
      claude: "Claude Code",
      films: "Films",
      privacy: "Privacy",
      faq: "FAQ",
      guide: "Guide",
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
      h1: "Pick up where you left off. <em>So does Claude Code.</em>",
      lead: "Acta is a project tracker for you, and a memory for Claude Code. One app where each project says where it stands, and one agent that has already read it.",
      install: "Install Acta",
      see: "See what it does",
      facts: "Free and open source. Windows, macOS and Linux. No account.",
      tour: "Acta in half a minute",
      tourAbout:
        "A Monday morning in Acta: what waits for you, the state of a bug, a Claude Code session that starts knowing it, and the week of all your projects.",
      list: {
        title: "One mission, three projects. <em>One list.</em>",
        lead: "You are a cloud developer on a mission: an orders platform, a partner API, a move to AWS. My week puts what is most pressing first, whatever the project.",
        points: [
          [
            "Monday, 9 am",
            "You left the platform on Thursday. The page of the topic says where it stands, what was decided and what comes next.",
          ],
          [
            "In the middle of a bug",
            "The fix waits for an evening that the tech lead has to choose. Acta has the question, the name and the date, and says when the answer is late.",
          ],
          [
            "Two months later",
            "“Why is the readiness probe separate?” The decision is in the timeline, with its date and its reason.",
          ],
        ],
      },
      claude: {
        title: "Say “go on”. <em>It already knows the rest.</em>",
        lead: "Claude Code starts on a topic, with its state, its decisions and your rules already read. As it works, the page of the topic keeps itself up to date.",
        points: [
          [
            "You explain nothing twice",
            "A session receives the part of your project that it needs, and asks Acta for the rest.",
          ],
          [
            "It writes what it did",
            "Progress, decisions, state: you read them on the page the next day, not in a terminal that you closed.",
          ],
          ["Several at once", "Each session has its own topic. Go to another one, and the first goes on."],
        ],
        briefing: "What Claude Code reads when it starts, in full",
        briefingAbout: "The real briefing, for this topic. About fifteen lines, and your context stays free.",
      },
      note: {
        title: "Write the idea down. <em>Sort it later.</em>",
        lead: "One shortcut from any page, one sentence, and you are back on your bug. When you have a moment, Claude Code proposes where each note goes. It writes nothing before your yes.",
      },
      depth: {
        title: "When the mission <em>gets thicker.</em>",
        lead: "People who do not answer, meetings, rules, reports. Each one has its place, and Claude Code knows it.",
        people: [
          "Who you are waiting for",
          "A question has a person and a date. When nothing comes, Claude Code writes the reminder, you read it, and it opens as a draft in Outlook or Teams. Acta never sends anything.",
        ],
        knowledge: [
          "What nobody should find out twice",
          "A rule written once is followed in all the sessions of the project. Acta marks the ones that may no longer be true.",
        ],
        meeting: [
          "A meeting becomes work",
          "Paste the transcript of an incident review. The decisions, the actions and the questions go to the right project.",
        ],
        report: [
          "The client’s report, already written",
          "Acta makes it from your topics, for the project or for the week. You untick what is not for them, then save it in Word or PDF.",
        ],
        more: "Read the chapter",
      },
      films: {
        title: "See it <em>at work.</em>",
        lead: "A film of about twenty seconds for each part of Acta. The guide has the details.",
        more: "Read the chapter",
      },
      privacy: {
        title: "Your client’s work <em>stays with you.</em>",
        lead: "Acta is an app on your computer. There is no account to create and no server that holds your notes.",
        items: [
          [
            "No tracking",
            "Acta does not follow what you do, and works offline: it uses the Internet for a few tasks only, all listed in the guide.",
          ],
          [
            "Encrypted",
            "Projects, notes and files are in one encrypted database on your disk. On macOS the key is a file beside it: turn on disk encryption as well.",
          ],
          [
            "What leaves",
            "What Claude Code reads goes to Anthropic, as in any session, and to OpenAI or Google if you turn on Codex or Gemini.",
          ],
        ],
        more: "Read what is stored, and where",
      },
      spec: {
        title: "And the rest of it",
        items: [
          [
            "Vault",
            "Passwords and keys, encrypted a second time. No agent is shown their values, but a command that you approve receives the one it needs.",
          ],
          [
            "Files and commits",
            "The files, the changes and the git history of the project, beside the work they belong to.",
          ],
          ["Dictation", "You speak, Acta writes. The sound never leaves your computer."],
          ["Workspace", "Tabs, split views, one palette for every command, and all of it from the keyboard."],
          [
            "The agent’s browser",
            "Claude Code can open your local site or a page you are signed in to. You see each action, and can stop it.",
          ],
          ["Other agents", "Codex and Gemini too, once you turn them on in the settings."],
          [
            "Backups",
            "One encrypted file, for everything or for one project. It opens with any tool that reads the age format.",
          ],
          ["Languages and themes", "English and French, dark and light."],
        ],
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
        title: "Your next Monday starts here",
        lead: "One command, no administrator rights. If you stop, your data stays yours: export it, or delete it.",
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
      features: "Fonctions",
      claude: "Claude Code",
      films: "Vidéos",
      privacy: "Confidentialité",
      faq: "FAQ",
      guide: "Guide",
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
      h1: "Reprenez où vous en étiez. <em>Claude Code aussi.</em>",
      lead: "Acta suit vos projets et sert de mémoire à Claude Code. Une application où chaque projet dit où il en est, et un agent qui l’a déjà lu.",
      install: "Installer Acta",
      see: "Voir ce que ça fait",
      facts: "Gratuit et open source. Windows, macOS et Linux. Aucun compte.",
      tour: "Acta en une demi-minute",
      tourAbout:
        "Un lundi matin dans Acta : ce qui vous attend, l’état d’un bug, une session Claude Code qui démarre en le connaissant, et la semaine de tous vos projets.",
      list: {
        title: "Une mission, trois projets. <em>Une seule liste.</em>",
        lead: "Vous êtes développeur cloud, en mission : une plateforme de commandes, une API pour les partenaires, une migration vers AWS. Ma semaine met le plus pressé en premier, quel que soit le projet.",
        points: [
          [
            "Lundi, 9 h",
            "Vous avez quitté la plateforme jeudi. La page du sujet dit où il en est, ce qui a été décidé et la prochaine étape.",
          ],
          [
            "En plein bug",
            "Le correctif attend un soir que la tech lead doit choisir. Acta garde la question, le nom et la date, et vous dit quand la réponse est en retard.",
          ],
          [
            "Deux mois plus tard",
            "« Pourquoi la sonde de disponibilité est-elle à part ? » La décision est dans le journal, avec sa date et sa raison.",
          ],
        ],
      },
      claude: {
        title: "Dites « continue ». <em>Il sait déjà le reste.</em>",
        lead: "Claude Code démarre sur un sujet, en ayant lu son état, ses décisions et vos règles. Pendant qu’il travaille, la page du sujet se met à jour toute seule.",
        points: [
          ["Rien à répéter", "Une session reçoit la partie du projet qui lui sert, et demande le reste à Acta."],
          [
            "Il note ce qu’il a fait",
            "Avancement, décisions, état : vous les relisez le lendemain sur la page, pas dans un terminal que vous avez fermé.",
          ],
          ["Plusieurs à la fois", "Chaque session a son sujet. Passez à un autre, la première continue."],
        ],
        briefing: "Ce que Claude Code lit en démarrant, en entier",
        briefingAbout:
          "Le vrai résumé, en anglais, pour ce sujet. Une quinzaine de lignes, et votre contexte reste libre.",
      },
      note: {
        title: "Notez l’idée. <em>Rangez‑la plus tard.</em>",
        lead: "Un raccourci depuis n’importe quelle page, une phrase, et vous êtes de retour sur votre bug. Quand vous avez un moment, Claude Code propose où ranger chaque note. Il n’écrit rien avant votre accord.",
      },
      depth: {
        title: "Quand la mission <em>s’épaissit.</em>",
        lead: "Des gens qui ne répondent pas, des réunions, des règles, des comptes rendus. Chacun a sa place, et Claude Code la connaît.",
        people: [
          "Qui vous attendez",
          "Une question a une personne et une date. Si rien ne vient, Claude Code écrit la relance, vous la lisez, et elle s’ouvre en brouillon dans Outlook ou Teams. Acta n’envoie jamais rien.",
        ],
        knowledge: [
          "Ce que personne ne devrait découvrir deux fois",
          "Une règle écrite une fois est suivie dans toutes les sessions du projet. Acta signale celles qui ne sont peut-être plus vraies.",
        ],
        meeting: [
          "Une réunion devient du travail",
          "Collez la transcription d’une revue d’incident. Les décisions, les actions et les questions vont dans le bon projet.",
        ],
        report: [
          "Le compte rendu du client, déjà écrit",
          "Acta le prépare à partir de vos sujets, pour le projet ou pour la semaine. Vous décochez ce qui n’est pas pour lui, puis vous l’enregistrez en Word ou en PDF.",
        ],
        more: "Lire le chapitre",
      },
      films: {
        title: "Voyez‑le <em>travailler.</em>",
        lead: "Une vidéo d’une vingtaine de secondes pour chaque partie d’Acta. Le guide donne les détails.",
        more: "Lire le chapitre",
      },
      privacy: {
        title: "Le travail de votre client <em>reste chez vous.</em>",
        lead: "Acta est une application sur votre ordinateur. Aucun compte à créer, aucun serveur qui garde vos notes.",
        items: [
          [
            "Aucun suivi",
            "Acta ne suit pas ce que vous faites et fonctionne hors ligne : il n’utilise Internet que pour quelques tâches, toutes dites dans le guide.",
          ],
          [
            "Chiffré",
            "Projets, notes et fichiers sont dans une base de données chiffrée, sur votre disque. Sous macOS, la clé est un fichier à côté : activez aussi le chiffrement du disque.",
          ],
          [
            "Ce qui sort",
            "Ce que Claude Code lit va chez Anthropic, comme dans toute session, et chez OpenAI ou Google si vous activez Codex ou Gemini.",
          ],
        ],
        more: "Lire ce qui est gardé, et où",
      },
      spec: {
        title: "Et tout le reste",
        items: [
          [
            "Accès",
            "Mots de passe et clés, chiffrés une seconde fois. Aucun agent n’en voit la valeur, mais une commande que vous autorisez reçoit celle dont elle a besoin.",
          ],
          [
            "Fichiers et commits",
            "Les fichiers, les modifications et l’historique git du projet, à côté du travail auquel ils appartiennent.",
          ],
          ["Dictée", "Vous parlez, Acta écrit. Le son ne quitte jamais votre ordinateur."],
          [
            "Espace de travail",
            "Des onglets, des vues divisées, une palette pour toutes les commandes, et tout au clavier.",
          ],
          [
            "Navigateur de l’agent",
            "Claude Code peut ouvrir votre site local ou une page où vous êtes connecté. Vous voyez chaque action, et vous pouvez l’arrêter.",
          ],
          ["Autres agents", "Codex et Gemini aussi, une fois activés dans les paramètres."],
          [
            "Sauvegardes",
            "Un fichier chiffré, pour tout ou pour un seul projet. Tout outil qui lit le format age peut l’ouvrir.",
          ],
          ["Langues et thèmes", "Français et anglais, sombre et clair."],
        ],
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
        title: "Votre prochain lundi commence ici",
        lead: "Une commande, sans droits d’administrateur. Si vous arrêtez, vos données restent à vous : exportez-les, ou supprimez-les.",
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
