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

export const TEXT = {
  en: {
    name: "English",
    skip: "Skip to the content",
    nav: { label: "Site", guide: "Guide", install: "Install", source: "Source code", language: "Français" },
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
      h1: "Know where each project stands. Claude Code does too.",
      lead: "Acta is a project tracker for you and a memory for Claude Code. You open a project and see where you were. Claude Code reads it when it starts, then writes down what it did.",
      install: "Install Acta",
      guide: "Read the guide",
      facts: "Free and open source. Windows, macOS and Linux. No account.",
      tour: "Acta in half a minute",
      tourAbout:
        "A Monday morning in Acta: what waits for you, the state of a bug, a Claude Code session that starts knowing it, and the week of all your projects.",
      week: {
        title: "One mission, several projects",
        lead: "You are a cloud developer on a mission. The client has an orders platform, a partner API and a move to AWS, and you work on all three. Do you know these moments?",
        items: [
          [
            "You left the orders platform on Thursday for the partner API. On Monday, where were you?",
            "The page of the topic says it: the state, what was decided, the next step.",
          ],
          [
            "You explain the same architecture to Claude Code for the third time this week.",
            "It starts with the topic, its decisions and your rules already read.",
          ],
          [
            "The fix is ready, but you can only deploy on an evening that the tech lead has to choose.",
            "The question is written, with who must answer and by when. Acta tells you when it is late.",
          ],
          [
            "In the middle of a production bug, you think of a way to cut the NAT gateway bill.",
            "One shortcut, one sentence, and you are back on the bug.",
          ],
          [
            "On Friday, the client asks where the three projects stand.",
            "Each report is already written from your topics. You untick what is not for them, and save it.",
          ],
          [
            "Two months later, someone asks why the readiness probe is separate.",
            "The decision is in the timeline, with its date and its reason.",
          ],
        ],
      },
      features: {
        title: "How it works, in films",
        more: "Read the chapter",
        items: [
          [
            "claude-code",
            "Claude Code starts on a topic, not on a folder",
            "It receives the state, the last decisions, the open questions and the memories that apply, in a few lines. As it works, it logs its progress and updates the state. Several sessions can run at once, each on its own topic.",
          ],
          [
            "notes",
            "Write the idea down, sort it later",
            "A note takes one shortcut, from any page. When you have a moment, Claude Code proposes where each one goes: a new topic, an answer, an entry in a timeline. It writes nothing before your yes.",
          ],
          [
            "records",
            "All your projects in one week",
            "Each piece of work is a topic with a status, a priority and a due date. My week puts the late ones and the next seven days in one list, across all the projects of the mission.",
          ],
          [
            "people",
            "Know who you are waiting for",
            "A question has a person and a date. When the answer does not come, Claude Code writes the reminder, you read it, and it opens as a draft in Outlook or Teams. Acta never sends anything.",
          ],
          [
            "knowledge",
            "Facts that do not have to be found twice",
            "“Never run terraform apply by hand” is a memory: Claude Code follows it in all the sessions of the project. Acta marks the ones that may no longer be true, and you check them in one click.",
          ],
          [
            "transcripts-and-voice",
            "A meeting becomes work",
            "Paste the transcript of an incident review. Claude Code files the decisions, the actions and the questions in the right project. You can also dictate your notes: the sound never leaves your computer.",
          ],
          [
            "data",
            "The report for the client is already there",
            "Acta makes it from your topics, for the whole project or for the week. You choose what the client reads, then save it in Word or PDF.",
          ],
        ],
      },
      briefing: {
        title: "What Claude Code reads when it starts",
        lead: "This is the whole briefing, for the topic of the films, with your name and your role in it. About fifteen lines on the work of this session: Claude Code asks Acta for the rest when it needs it, and your context stays free.",
      },
      privacy: {
        title: "No server between you and your client's work",
        items: [
          ["On your computer", "There is no Acta account, no Acta server and no usage tracking."],
          [
            "Encrypted",
            "Projects, notes and files are in one encrypted database on your disk. On macOS the key is a file beside it: turn on disk encryption as well.",
          ],
          [
            "What leaves",
            "What Claude Code reads goes to Anthropic, as in any session, and to OpenAI or Google if you turn on Codex or Gemini. Passwords and keys are in a vault: no agent is shown their values, but a command that you approve receives the one it needs.",
          ],
        ],
        more: "Read what is stored, and where",
      },
      faq: {
        title: "Questions",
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
        title: "Try it on one project",
        lead: "One command, no administrator rights. If you stop, your data stays yours: export it, or delete it.",
      },
    },
    guide: {
      title: "Guide",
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
    nav: { label: "Site", guide: "Guide", install: "Installer", source: "Code source", language: "English" },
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
      h1: "Sachez où en est chaque projet. Claude Code aussi.",
      lead: "Acta suit vos projets et sert de mémoire à Claude Code. Vous ouvrez un projet et voyez où vous en étiez. Claude Code le lit en démarrant, puis note ce qu’il a fait.",
      install: "Installer Acta",
      guide: "Lire le guide",
      facts: "Gratuit et open source. Windows, macOS et Linux. Aucun compte.",
      tour: "Acta en une demi-minute",
      tourAbout:
        "Un lundi matin dans Acta : ce qui vous attend, l’état d’un bug, une session Claude Code qui démarre en le connaissant, et la semaine de tous vos projets.",
      week: {
        title: "Une mission, plusieurs projets",
        lead: "Vous êtes développeur cloud, en mission. Le client a une plateforme de commandes, une API pour ses partenaires et une migration vers AWS, et vous travaillez sur les trois. Ces moments vous parlent ?",
        items: [
          [
            "Jeudi, vous avez quitté la plateforme de commandes pour l’API partenaires. Lundi, où en étiez-vous ?",
            "La page du sujet le dit : l’état, ce qui a été décidé, la prochaine étape.",
          ],
          [
            "Vous expliquez la même architecture à Claude Code pour la troisième fois de la semaine.",
            "Il démarre en ayant déjà lu le sujet, ses décisions et vos règles.",
          ],
          [
            "Le correctif est prêt, mais la mise en production attend un soir que la tech lead doit choisir.",
            "La question est écrite, avec qui doit répondre et pour quand. Acta vous dit quand elle est en retard.",
          ],
          [
            "En plein bug de production, vous pensez à un moyen de réduire la facture NAT.",
            "Un raccourci, une phrase, et vous êtes de retour sur le bug.",
          ],
          [
            "Vendredi, le client demande où en sont les trois projets.",
            "Chaque compte rendu est déjà écrit à partir de vos sujets. Vous décochez ce qui n’est pas pour lui, et vous l’enregistrez.",
          ],
          [
            "Deux mois plus tard, quelqu’un demande pourquoi la sonde de disponibilité est à part.",
            "La décision est dans le journal, avec sa date et sa raison.",
          ],
        ],
      },
      features: {
        title: "Comment ça marche, en vidéo",
        more: "Lire le chapitre",
        items: [
          [
            "claude-code",
            "Claude Code démarre sur un sujet, pas sur un dossier",
            "Il reçoit l’état, les dernières décisions, les questions ouvertes et les mémoires utiles, en quelques lignes. En travaillant, il note son avancement et met l’état à jour. Plusieurs sessions peuvent tourner en même temps, chacune sur son sujet.",
          ],
          [
            "notes",
            "Notez l’idée, rangez-la plus tard",
            "Une note se prend d’un raccourci, depuis n’importe quelle page. Quand vous avez un moment, Claude Code propose où ranger chacune : un nouveau sujet, une réponse, une ligne de journal. Il n’écrit rien avant votre accord.",
          ],
          [
            "records",
            "Tous vos projets dans une semaine",
            "Chaque travail est un sujet, avec un statut, une priorité et une échéance. Ma semaine réunit les retards et les sept prochains jours dans une seule liste, pour tous les projets de la mission.",
          ],
          [
            "people",
            "Sachez qui vous attendez",
            "Une question a une personne et une date. Si la réponse ne vient pas, Claude Code écrit la relance, vous la lisez, et elle s’ouvre en brouillon dans Outlook ou Teams. Acta n’envoie jamais rien.",
          ],
          [
            "knowledge",
            "Ce qu’on ne devrait pas découvrir deux fois",
            "« Jamais de terraform apply à la main » est une mémoire : Claude Code la suit dans toutes les sessions du projet. Acta signale celles qui ne sont peut-être plus vraies, et vous les vérifiez d’un clic.",
          ],
          [
            "transcripts-and-voice",
            "Une réunion devient du travail",
            "Collez la transcription d’une revue d’incident. Claude Code range les décisions, les actions et les questions dans le bon projet. Vous pouvez aussi dicter vos notes : le son ne quitte jamais votre ordinateur.",
          ],
          [
            "data",
            "Le compte rendu du client est déjà là",
            "Acta le prépare à partir de vos sujets, pour tout le projet ou pour la semaine. Vous choisissez ce que le client lira, puis vous l’enregistrez en Word ou en PDF.",
          ],
        ],
      },
      briefing: {
        title: "Ce que Claude Code lit en démarrant",
        lead: "Voici le résumé entier, pour le sujet des vidéos, avec votre nom et votre fonction. Une quinzaine de lignes, en anglais, sur le travail de cette session : Claude Code demande le reste à Acta quand il en a besoin, et votre contexte reste libre.",
      },
      privacy: {
        title: "Aucun serveur entre vous et le travail de votre client",
        items: [
          ["Sur votre ordinateur", "Il n’y a ni compte Acta, ni serveur Acta, ni suivi d’utilisation."],
          [
            "Chiffré",
            "Projets, notes et fichiers sont dans une base de données chiffrée, sur votre disque. Sous macOS, la clé est un fichier à côté : activez aussi le chiffrement du disque.",
          ],
          [
            "Ce qui sort",
            "Ce que Claude Code lit va chez Anthropic, comme dans toute session, et chez OpenAI ou Google si vous activez Codex ou Gemini. Les mots de passe et les clés sont à part, dans les accès : aucun agent n’en voit la valeur, mais une commande que vous autorisez reçoit celle dont elle a besoin.",
          ],
        ],
        more: "Lire ce qui est gardé, et où",
      },
      faq: {
        title: "Questions",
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
        title: "Essayez-le sur un projet",
        lead: "Une commande, sans droits d’administrateur. Si vous arrêtez, vos données restent à vous : exportez-les, ou supprimez-les.",
      },
    },
    guide: {
      title: "Guide",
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
