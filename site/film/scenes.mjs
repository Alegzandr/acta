/**
 * What each film shows, in the order of the site. One mission, as a cloud consultant lives it: three projects at one
 * client, a bug in production, a bill to cut, people to wait for. `L(english, french)` is what the person or the
 * stand-in for Claude Code writes; the names of the app's own buttons come from its strings, so that a film breaks
 * when a button goes.
 */
const DIM = "\u001b[2m";
const BOLD = "\u001b[1m";
const OFF = "\u001b[0m";

const row = (film, title) => film.page.locator(".a-tree-row").filter({ hasText: title }).first();
const errors = (film) => row(film, film.L("502 errors at", "Erreurs 502"));
const nat = (film) => row(film, film.L("Cut the NAT", "Réduire la facture"));
const start = (film) =>
  film.page
    .locator("main")
    .getByRole("button", { name: film.t("tool.start_with") })
    .first();
/** Starts Claude Code from the page, then leaves the pointer where it covers nothing. */
/** Where a note is written. */
const NOTE = { x: 320, y: 30, width: 640, height: 230 };
const launch = async (film) => {
  await film.click(start(film), { wait: 700 });
  await film.point(film.page.locator(".xterm-screen").first(), { x: 330, y: 330 });
};
/** Opens the topic, then leaves the tree, whose tooltip would hide a row. */
const visit = async (film) => {
  await film.click(errors(film));
  await film.point(film.page.locator("main").first(), { x: 420, y: 560 });
};
/** Whether the stand-in printed this. */
const printed = (film, text) => async () =>
  (await film.page.locator(".xterm-rows").allInnerTexts()).join("\n").replaceAll("\u00a0", " ").includes(text);
/** Whether the page shows this. */
const shows = (film, text) => () => film.page.locator("main").getByText(text).first().isVisible();
/** Something of the menus, by what the palette finds for it. */
async function command(film, key) {
  await film.key("Control+k", { hold: 200 });
  await film.type(film.t(key).replace("…", ""), { each: 30 });
  await film.key("Enter", { wait: 600 });
}
/** What the person typed to Claude Code. */
const asked = (text) => ({ print: `${BOLD}> ${text}${OFF}\n`, wait: 900, state: "working" });

const DONE = ["Ready for production", "Prêt pour la production"];
/** The session of the first topic, from the briefing to what it writes in Acta. */
const session = (L) => [
  {
    print: `${DIM}${L("Acta: T-1, its state, 2 decisions, 1 question", "Acta : T-1, son état, ses décisions, 1 question")}${OFF}\n`,
    wait: 900,
  },
  asked(L("Go on with the next step", "Continue avec la prochaine étape")),
  { print: L("Next step: let the old pods finish", "Prochaine étape : laisser finir les anciens pods"), wait: 800 },
  { print: L("Editing src/ready.ts", "Modification de src/ready.ts"), wait: 800 },
  { print: L("20 deploys on staging, no request lost", "20 déploiements de test, aucune requête perdue"), wait: 700 },
  {
    print: L("Writing it down in Acta", "Noté dans Acta"),
    act: "log",
    with: {
      topicId: 1,
      kind: "progress",
      text: L(
        "Old pods finish their requests before they stop. 20 deploys on staging, none lost.",
        "Les anciens pods finissent leurs requêtes avant de s’arrêter. 20 déploiements de test, aucune perte.",
      ),
      state: L(`${DONE[0]}. Waits for the evening Marie chooses.`, `${DONE[1]}. Attend le soir choisi par Marie.`),
    },
    wait: 1_200,
  },
];

/** The first film's: what an agent answers to who comes back after some days. The same words are on the first page. */
const back = (L) => [
  {
    print: `${DIM}${L("Acta passes on: state, decisions, 1 question", "Acta transmet : l’état, les décisions, 1 question")}${OFF}\n`,
    wait: 700,
  },
  asked(L("Where were we?", "Où en étions-nous ?")),
  {
    print: `${BOLD}${L("Where it stands:", "Où on en est :")}${OFF} ${L("fixed on staging", "corrigé en préproduction")}`,
    wait: 1_100,
  },
  {
    print: `${BOLD}${L("Decided:", "Décidé :")}${OFF} ${L("wait for the database", "attendre la base de données")}`,
    wait: 1_100,
  },
  {
    print: `${BOLD}${L("Next:", "Ensuite :")}${OFF} ${L("let requests finish\n", "laisser finir les requêtes\n")}`,
    wait: 3_000,
  },
  asked(L("Go on", "Continue")),
  { print: L("Editing src/ready.ts", "Modification de src/ready.ts"), wait: 1_000 },
  { print: L("20 deploys on staging, no request lost", "20 déploiements de test, aucune requête perdue"), wait: 1_000 },
  {
    print: L("Writing it down in Acta", "Noté dans Acta"),
    act: "log",
    with: {
      topicId: 1,
      kind: "progress",
      text: L(
        "Requests finish before a server stops. 20 deploys on staging, none lost.",
        "Les requêtes se terminent avant l’arrêt d’un serveur. 20 déploiements de test, aucune perte.",
      ),
      state: L(`${DONE[0]}. Waits for the evening Marie chooses.`, `${DONE[1]}. Attend le soir choisi par Marie.`),
    },
    wait: 1_200,
  },
];

export const SCENES = {
  // The first film anyone sees: an agent takes work up again, where it was left.
  tour: {
    pace: "lively",
    async play(film) {
      const { page, L, t, say, read, snap, click, live, script, zoom, hold, settle, poster } = film;
      await errors(film).click();
      await page.mouse.move(420, 560);
      await settle(700);
      await zoom({ x: 240, y: 40, width: 660, height: 300 }, 1.6);
      await snap();
      await say("Monday, 9 am. You come back to a bug", "Lundi, 9 h. Vous reprenez un bug");
      await read(1_300);
      await say("One click, and your agent starts", "Un clic, et votre agent démarre");
      await zoom({ x: 700, y: 0, width: 560, height: 340 }, 1.3);
      script(back(L));
      await launch(film);
      await read(300);
      await say("It already knows where you were", "Il sait déjà où vous en étiez");
      await zoom({ x: 680, y: 105, width: 590, height: 340 }, 1.7);
      await live(printed(film, L("let requests finish", "laisser finir les requêtes")));
      await live(printed(film, L("> Go on", "> Continue")));
      poster();
      await read(300);
      await say("It gets to work", "Il se met au travail");
      await live(shows(film, L(...DONE)));
      await read(300);
      await say("And writes down what it did, for the next time", "Et il note ce qu’il a fait, pour la prochaine fois");
      await zoom({ x: 270, y: 200, width: 440, height: 400 }, 1.7);
      await settle(200);
      await read(1_300);
      await say(
        "You see what waits for you, in every project",
        "Vous voyez ce qui vous attend, tous projets confondus",
      );
      await zoom({ x: 0, y: 380, width: 700, height: 420 }, 1.3);
      await click(page.getByText(t("week.title")).first());
      await film.key("Control+Shift+B", { hold: 0 });
      await zoom({ x: 230, y: 40, width: 1000, height: 600 }, 1.2);
      await read(1_200);
      await zoom(null);
      await hold(1_600);
    },
  },

  "getting-started": {
    empty: true,
    async play(film) {
      const { page, L, t, say, read, snap, click, point, type, key, zoom, poster } = film;
      await snap();
      await say("First start: say which agent you use", "Premier lancement : dites quel agent vous utilisez");
      await zoom({ x: 360, y: 310, width: 560, height: 160 }, 1.35);
      await point(page.getByRole("radio", { name: "Claude Code" }));
      await read(500);
      await zoom(null);
      await say("Choose the folder of a project, or only a name", "Choisissez le dossier d’un projet, ou juste un nom");
      await click(page.getByRole("button", { name: t("firstrun.name") }));
      await type(L("Orders platform", "Plateforme commandes"));
      await key("Enter", { wait: 800 });
      poster();
      await say(
        "Your project is ready, with the next steps beside it",
        "Le projet est prêt, avec les étapes suivantes à côté",
      );
      await read(900);
      await say("Write a first note: what is on your mind?", "Écrivez une première note : qu’avez-vous en tête ?");
      await zoom(NOTE, 1.45);
      await key("Control+n");
      await type(L("502 errors at each deploy since Thursday", "Des erreurs 502 à chaque déploiement depuis jeudi"));
      await key("Control+Enter", { wait: 600 });
      await zoom(null);
      await key("Control+i", { wait: 600 });
      await read(900);
    },
  },

  records: {
    async play(film) {
      const { page, L, t, say, read, snap, click, type, key, zoom, poster } = film;
      await snap();
      await say("A topic for each piece of work, grouped in epics", "Un sujet par travail à faire, groupés en epics");
      await read(500);
      await say("Ctrl+T, a title, and it exists", "Ctrl+T, un titre, et il existe");
      await click(row(film, L("Costs and alerts", "Coûts et alertes")));
      await key("Control+t");
      await type(L("Delete the unused disks", "Supprimer les disques inutilisés"));
      await key("Enter", { wait: 700 });
      await read(300);
      await say("S sets the status, P the priority, D the due date", "S pour le statut, P la priorité, D l’échéance");
      await zoom({ x: 230, y: 40, width: 640, height: 340 }, 1.5);
      await key("s", { hold: 900 });
      await key("3");
      await key("p", { hold: 900 });
      await key("2");
      await key("d", { hold: 300 });
      await type(L("in 3d", "dans 3 j"));
      await key("Enter", { wait: 500 });
      await read(700);
      await zoom(null);
      await say(
        "My week: every project, the most pressing first",
        "Ma semaine : tous les projets, le plus pressé d’abord",
      );
      await click(page.getByText(t("week.title")).first());
      await zoom({ x: 240, y: 40, width: 900, height: 560 }, 1.25);
      await read(1_400);
      poster();
    },
  },

  notes: {
    async play(film) {
      const { page, L, t, say, read, click, type, key, live, script, zoom, settle, poster } = film;
      await visit(film);
      await say("In the middle of a bug, another idea: Ctrl+N", "En plein bug, une autre idée : Ctrl+N");
      await zoom(NOTE, 1.45);
      await key("Control+n");
      await type(
        L("Delete the preview environments after 7 days", "Supprimer les environnements de test après 7 jours"),
      );
      await read();
      await key("Control+Enter", { wait: 500 });
      await zoom(null);
      await say("Written, and you never left your page", "C’est noté, sans avoir quitté la page");
      await read(300);
      await say("Later, Claude Code files the whole inbox", "Plus tard, Claude Code classe toute la boîte");
      await key("Control+i", { wait: 600 });
      const both = L("Count both regions in the costs", "Compter les deux régions dans les coûts");
      const short = L("Short-lived preview environments", "Environnements de test éphémères");
      script([
        asked("/acta:triage"),
        { print: L("3 notes to file:\n", "3 notes à classer :\n"), wait: 400 },
        { print: `1. ${L("New topic, Costs and alerts", "Nouveau sujet, Coûts et alertes")}\n   ${both}`, wait: 400 },
        { print: `2. ${L("Marie’s answer, on T-1", "La réponse de Marie, sur T-1")}`, wait: 400 },
        { print: `3. ${L("New topic, Deployments", "Nouveau sujet, Déploiements")}\n   ${short}\n`, wait: 500 },
        { print: L("Shall I write this?", "Je l’écris ?"), state: "waiting", wait: 1_800 },
        asked(L("yes", "oui")),
        { act: "noteTopic", with: { id: 1, title: both, epicId: 2 }, wait: 400 },
        { act: "noteEntry", with: { id: 2, topicId: 1 }, wait: 400 },
        { act: "noteTopic", with: { id: 3, title: short, epicId: 1 }, wait: 400 },
        { print: L("Filed.", "Classées.") },
      ]);
      await click(page.getByRole("button", { name: t("inbox.file") }).first(), { wait: 600 });
      await say("It proposes, you say yes", "Il propose, vous dites oui");
      await live(printed(film, L("Filed.", "Classées.")));
      await settle(500);
      await say("Each note says where it went", "Chaque note dit où elle est partie");
      await click(page.getByRole("radio", { name: t("inbox.filter.filed") }));
      poster();
      await read(1_200);
    },
  },

  agent: {
    async play(film) {
      const { L, say, read, snap, click, live, script, zoom, settle, poster } = film;
      await click(errors(film));
      await snap();
      await say(
        "Start Claude Code on the topic, not on a folder",
        "Lancez Claude Code sur le sujet, pas sur un dossier",
      );
      script(session(L));
      await launch(film);
      await say("It has read where you were: just say “go on”", "Il a lu où vous en étiez : dites juste « continue »");
      await zoom({ x: 680, y: 50, width: 590, height: 340 }, 1.6);
      await live(shows(film, L(...DONE)));
      await say(
        "The progress and the new state arrive on the page",
        "L’avancement et le nouvel état arrivent sur la page",
      );
      await zoom({ x: 280, y: 200, width: 420, height: 380 }, 1.5);
      await read(1_300);
      await zoom(null);
      poster();
      await say(
        "Switch to the NAT bill: the first session goes on",
        "Passez à la facture NAT : la première session continue",
      );
      await click(nat(film));
      script([
        {
          print: `${DIM}${L("Acta: T-5, its state, 3 memories", "Acta : T-5, son état, 3 mémoires")}${OFF}\n`,
          wait: 500,
        },
        asked(L("Do the second region", "Fais la deuxième région")),
        { print: L("Editing infra/network.tf", "Modification de infra/network.tf"), wait: 900 },
        {
          print: L("No terraform apply by hand: opening a plan", "Pas de terraform apply à la main : j’ouvre un plan"),
          wait: 60_000,
        },
      ]);
      await launch(film);
      await say("Each session knows its topic, and your rules", "Chaque session connaît son sujet, et vos règles");
      await live(printed(film, "terraform apply"));
      await settle(300);
      await read(1_300);
    },
  },

  knowledge: {
    async play(film) {
      const { page, L, t, say, read, snap, click, key, zoom, poster } = film;
      await key("Control+l", { wait: 700 });
      await snap();
      await say("What nobody should have to discover twice", "Ce que personne ne devrait découvrir deux fois");
      await read(400);
      await say("Documents to read again, like an architecture", "Des documents à relire, comme une architecture");
      await click(page.getByText(L("The path of a request", "Le trajet d’une requête")).first(), { wait: 600 });
      poster();
      await read(700);
      await say(
        "Memories: one fact that Claude Code will respect",
        "Des mémoires : un fait que Claude Code respectera",
      );
      await click(page.getByText(L("Never run terraform", "Jamais de terraform")).first(), { wait: 600 });
      await read(700);
      await say(
        "Acta marks the ones that may no longer be true",
        "Acta signale celles qui ne sont peut-être plus vraies",
      );
      await click(page.getByText(L("Staging sleeps", "La préproduction dort")).first(), { wait: 600 });
      await read(700);
      await say("Still true? One click, and it is checked", "Toujours vrai ? Un clic, et c’est vérifié");
      await zoom({ x: 660, y: 130, width: 600, height: 300 }, 1.4);
      await click(page.getByRole("button", { name: t("kb.verify") }).first(), { wait: 700 });
      await read(900);
    },
  },

  people: {
    async play(film) {
      const { page, L, t, say, read, snap, click, script, live, zoom, settle, poster } = film;
      await click(errors(film));
      await snap();
      await say("You are waiting for an answer: from whom, by when", "Vous attendez une réponse : de qui, pour quand");
      await zoom({ x: 860, y: 170, width: 400, height: 260 }, 1.7);
      await read(700);
      await zoom(null);
      await say("Ask Claude Code to write the reminder", "Demandez à Claude Code d’écrire la relance");
      const subject = L("Orders: which evening for production?", "Commandes : quel soir pour la production ?");
      const text = L(
        "Hi Marie,\n\nThe 502 errors at each deploy are fixed on staging: 20 deploys, no request lost.\n\nWhich evening can I put it in production? It takes ten minutes, and I can go back at any time.\n\nAlexandre",
        "Salut Marie,\n\nLes erreurs 502 à chaque déploiement sont corrigées en préproduction : 20 déploiements, aucune requête perdue.\n\nQuel soir puis-je passer en production ? Il faut dix minutes, et je peux revenir en arrière à tout moment.\n\nAlexandre",
      );
      const message = { owner: { level: "topic", id: 1 }, channel: "mail", to: [1], subject, text };
      script([
        asked("/acta:message Q-1"),
        {
          print: L("Reading the question and how to write to Marie", "Lecture de la question et du ton pour Marie"),
          wait: 900,
        },
        { print: L("It is on the page.", "C’est sur la page."), act: "message", with: message },
      ]);
      await click(page.getByText(L("Which evening can we", "Quel soir peut-on")).first(), {
        button: "right",
        wait: 500,
      });
      await click(page.getByRole("menuitem", { name: t("message.write") }), { wait: 600 });
      await live(printed(film, L("It is on the page.", "C’est sur la page.")));
      await settle(600);
      await say("Read it, change what you like", "Relisez, changez ce que vous voulez");
      await click(page.getByRole("button", { name: t("message.read"), exact: true }).first(), { wait: 800 });
      poster();
      await read(900);
      await say("It opens as a draft. You send it, never Acta", "Il s’ouvre en brouillon. C’est vous qui l’envoyez");
      await read(1_200);
    },
  },

  "transcripts-and-voice": {
    async play(film) {
      const { page, app, L, t, say, read, snap, click, script, live, key, settle, poster } = film;
      await snap();
      await say("After the incident review, add its transcript", "Après la revue d’incident, ajoutez la transcription");
      await command(film, "transcript.add");
      const text = L(
        "Marie Laurent: Last night the deploy cut the orders for eleven minutes.\nAlexandre: I was alone, and I looked for the right version to go back to.\nMarie Laurent: From now on, no deploy without two people online.\nTomas Berg: And we need a written rollback procedure.\nAlexandre: I write it. Who tells the partners about the incident?\nMarie Laurent: I will see with Karim.",
        "Marie Laurent : Hier soir, le déploiement a coupé les commandes onze minutes.\nAlexandre : J’étais seul, et j’ai cherché vers quelle version revenir.\nMarie Laurent : Désormais, pas de déploiement sans deux personnes en ligne.\nTomas Berg : Et il nous faut une procédure de retour arrière écrite.\nAlexandre : Je l’écris. Qui prévient les partenaires de l’incident ?\nMarie Laurent : Je vois avec Karim.",
      );
      await app.evaluate(({ clipboard }, words) => clipboard.writeText(words), text);
      await key("Control+v", { wait: 800 });
      await say("Paste the text: Acta finds who spoke", "Collez le texte : Acta trouve qui a parlé");
      await read(700);
      await click(page.getByRole("button", { name: t("transcript.add_button"), exact: true }).last(), { wait: 800 });
      await say("Claude Code turns the talk into work", "Claude Code transforme la discussion en travail");
      script([
        asked("/acta:transcript R-1"),
        { print: L("Reading 6 lines", "Lecture de 6 lignes"), wait: 800 },
        {
          print: L("1 decision", "1 décision"),
          act: "log",
          with: {
            topicId: 1,
            kind: "decision",
            text: L("No deploy without two people online.", "Pas de déploiement sans deux personnes en ligne."),
          },
          wait: 600,
        },
        {
          print: L("1 new topic", "1 nouveau sujet"),
          act: "topic",
          with: {
            projectId: 1,
            epicId: 1,
            title: L("Write the rollback procedure", "Écrire la procédure de retour arrière"),
            status: "planned",
          },
          wait: 600,
        },
        {
          print: L("1 question for Marie", "1 question pour Marie"),
          act: "ask",
          with: {
            owner: { level: "project", id: 1 },
            text: L("Who tells the partners about the incident?", "Qui prévient les partenaires de l’incident ?"),
            askedTo: 1,
            inDays: 2,
          },
          wait: 600,
        },
        { print: L("Done.", "Terminé."), act: "processed", with: 1 },
      ]);
      await click(page.getByRole("button", { name: t("transcript.process") }).first(), { wait: 800 });
      await live(printed(film, L("Done.", "Terminé.")));
      await settle(600);
      poster();
      await say(
        "A decision, a topic, a question: nothing is lost",
        "Une décision, un sujet, une question : rien ne se perd",
      );
      await read(1_500);
    },
  },

  "files-and-commits": {
    async play(film) {
      const { page, L, say, read, snap, click, key, poster } = film;
      await click(errors(film));
      await snap();
      await say("A file named in a note opens in one click", "Un fichier cité dans une note s’ouvre en un clic");
      await click(page.locator("main").getByText("src/ready.ts").first(), { wait: 900 });
      await read(900);
      await say("Beside it, all the files of the folder", "À côté, tous les fichiers du dossier");
      await key("Control+Shift+E", { wait: 800 });
      await read(500);
      await say("And what Claude Code changed, before you commit", "Et ce que Claude Code a changé, avant de commiter");
      await key("Control+Shift+G", { wait: 1_000 });
      await click(page.getByRole("option", { name: L(/^Uncommitted/, /non commit/i) }).first(), { wait: 800 });
      await click(page.getByText("ready.ts").last(), { wait: 1_000 });
      poster();
      await read(1_500);
    },
  },

  workbench: {
    async play(film) {
      const { say, read, key, type, poster } = film;
      await visit(film);
      await say("Ctrl+K finds a topic, a decision, a command", "Ctrl+K trouve un sujet, une décision, une commande");
      await key("Control+k");
      await type("nat");
      await read(800);
      await key("Control+Enter", { wait: 700 });
      await say("Pages open in tabs, or side by side", "Les pages s’ouvrent en onglets, ou côte à côte");
      await key("Control+\\", { wait: 800 });
      poster();
      await read(900);
      await say("Ctrl+/ lists every shortcut", "Ctrl+/ donne tous les raccourcis");
      await key("Control+/", { wait: 800 });
      await read(1_000);
    },
  },

  vault: {
    async play(film) {
      const { page, t, say, read, snap, click, type, key, zoom, poster } = film;
      const dialog = page.getByRole("dialog");
      await click(page.getByText(t("vault.title"), { exact: true }).last());
      await snap();
      await say("AWS keys and passwords have their own lock", "Clés AWS et mots de passe ont leur propre serrure");
      await click(page.getByRole("button", { name: t("vault.create_ellipsis") }), { wait: 600 });
      const words = "correct horse battery staple";
      await type(words, { each: 15 });
      await click(dialog.locator("input").nth(1), { wait: 100 });
      await type(words, { each: 15 });
      await click(dialog.getByRole("button", { name: t("vault.create.continue") }), { wait: 600 });
      await click(dialog.getByText(t("vault.create.written")), { wait: 300 });
      await click(dialog.getByRole("button", { name: t("vault.create.confirm") }), { wait: 2_500 });
      await click(page.getByRole("button", { name: t("vault.new") }).last(), { wait: 400 });
      await say("A key belongs to a project, and stays sealed", "Une clé appartient à un projet, et reste scellée");
      await click(page.getByRole("menuitem", { name: t("vault.kind.api_key") }), { wait: 700 });
      await type("Datadog, production");
      await key("Enter", { wait: 500 });
      await type("9f2c71d04be8", { each: 25 });
      await key("Enter", { wait: 700 });
      await read(300);
      poster();
      await say(
        "Claude Code does not know it exists, unless you say so",
        "Claude Code l’ignore, sauf si vous l’autorisez",
      );
      await zoom({ x: 660, y: 330, width: 590, height: 420 }, 1.5);
      await click(page.getByRole("radio", { name: t("vault.access.on"), exact: true }).first(), { wait: 600 });
      await read(300);
      await click(page.getByText(t("vault.use.run"), { exact: true }).first(), { wait: 600 });
      await say(
        "Then it asks each time, and you read the exact command",
        "Il demande alors à chaque fois, commande exacte à l’appui",
      );
      await read(1_200);
    },
  },

  clients: {
    async play(film) {
      const { page, t, say, read, snap, click, poster } = film;
      await snap();
      await say("Friday: the client asks where things stand", "Vendredi : le client demande où on en est");
      await command(film, "client.title");
      await say("The report is already written, from your topics", "Le compte rendu est déjà écrit, depuis vos sujets");
      await read(700);
      await say("Untick what the client must not read", "Décochez ce que le client ne doit pas lire");
      await click(
        page.getByRole("dialog").getByText(film.L("Fewer alerts at night", "Moins d’alertes la nuit")).first(),
        { wait: 500 },
      );
      await read(500);
      await say("This week only, in Word or PDF", "Cette semaine seulement, en Word ou en PDF");
      await click(page.getByRole("dialog").getByText(t("client.span.week")).first(), { wait: 700 });
      poster();
      await click(page.getByRole("dialog").getByText("PDF").first(), { wait: 400 });
      await read(1_400);
    },
  },
};
