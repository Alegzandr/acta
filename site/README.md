# The site

<https://acta.alegzandr.com>: what Acta is, films of it, the whole Guide and how to install it, in English
and in French. Static pages, without a framework.

```sh
node site/build.mjs        # writes site/out
npx serve site/out         # or any other static server
```

`.github/workflows/site.yml` builds it on each push that touches it, and puts it online from `main`.

The address is `BASE` in `build.mjs`, and must be the same in three other places: **Settings > Pages** of the repository
(Source: GitHub Actions, then Custom domain), the DNS (`acta`, a CNAME to `alegzandr.github.io`, without a proxy at least
until GitHub has made the certificate) and the README. With this source, GitHub reads no `CNAME` file.

| What | Where |
|---|---|
| The chapters | `docs/guide`, as the app and GitHub read them. Nothing is copied. |
| The rest of the text | `text.mjs`, the same shape in both languages |
| The pages, their descriptions and data for search engines | `pages.mjs` |
| Markdown to HTML | `markdown.mjs`. It stops the build at anything it cannot draw. |
| The look | `style.css` for every page and `home.css` for the first one, on the app's own `tokens.css` ([DESIGN.md](../DESIGN.md)). Two themes: the system's, or the one chosen with the button. |
| The planet of the first screen | `orbit.mjs`: three.js and shaders, bundled into `orbit.js` (125 KB compressed), for the first page only. The clouds are painted once, then it draws thirty pictures a second, and none out of sight, and one alone for who asked for less movement. `site.js` loads it only on a graphics card, and not for who saves data. It places itself from the words. |
| The screens of the app on the first page | `media/shots`, taken from the real app by `film/shots.mjs` |
| The diagrams on the first page, and the icons | `fragments.tsx`, drawn when the site is built |
| The films, their pictures and captions | `media` |
| The fonts | the app's own Schibsted Grotesk, copied from `assets/fonts` with its licence, and in `fonts` the Latin letters of its JetBrains Mono |

The language is chosen at the bottom of each page and kept in the browser. On a first visit, an English page sends who reads French to the French one, unless they come from a page of the site.

`tests/site.test.ts` checks every link, the titles and descriptions, and that both languages say the same things.

## The first page

What it follows, from the user's own reviews: few words, room, one picture for each idea and no two alike. One colour
for each section, on its icons, and behind its pictures in light only. Only what explains something moves, and only
links inside a text are underlined under the pointer. What looks like a screen of Acta is one, taken from the app: an
interface drawn for the site misleads. An idea that no screen shows is a diagram, and looks like one. The agents are named together, none before the others.

The first screen is the planet's and the title's: the film waits under it, as both at once ask for the eye. The planet
stays realistic, keeps to the side the words leave free, fades behind them, and does not answer the pointer.

## The films and the captures

Made again by one command each, when a screen they show has changed.

`film/` drives the real app on made-up data: the mission of a cloud consultant, with several projects at one client.
Claude Code is played by a stand-in (`film/demo.ts`) that writes to Acta through the same core, so that a film costs
nothing and is the same each time. The site says so.

```sh
npm run build                                          # the app as it is now
npm run film -- tour,notes --only fr --stills /tmp/s   # one picture for each caption, no film: look at them first
npm run film -- tour,notes                             # in both languages and both themes; without a name, all of them
node site/film/card.mjs                                # the picture of shared links, after the first film
npm run shots                                          # the screens of the first page, media/shots (four minutes)
npm run captures                                       # the pictures of the README, docs/images
```

It runs on Linux (a cloud session does), with ffmpeg, Xvfb and Playwright, which Acta does not depend on. Watch each
film before you commit it.

- The page shows a film in its own theme: the light one ends in `-light`. `--theme light` makes only that one. The first film also has
  a small version for phones, which ends in `-small`.
- `scenes.mjs` says what happens. Names of buttons come from the app's strings: a scene stops when a button goes.
- `captures.mjs` has one line for each capture.
- `shots.mjs` goes through the app once for each language and theme. A phone gets its own pictures where a whole window
  would be too small to read (`-small`).
- `camera.mjs` draws the pointer, the camera and the captions over still pictures of the app. When the camera comes
  close, the window leans away in true perspective (`lean`, in degrees). The first film is `lively` (60 pictures a
  second, quick moves), those of the chapters are `gentle`. `crf` is the quality: at 19 the moves look like the
  original, over 23 the thin lines of the dark theme go away and blocks show. The picture is 2160 wide, so that it is
  sharp on a whole screen. The ground behind the window is one flat colour: gradients that move come out in bands.
- One picture takes the place of the other at once, as in the app: in a fade, letters look doubled.
- A film stays in the history of git for good: commit it once, when it is right, and only make again the ones that
  no longer look like the app.
