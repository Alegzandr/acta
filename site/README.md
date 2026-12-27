# The site

<https://alegzandr.github.io/acta/>: what Acta is, films of it, the whole Guide and how to install it, in English
and in French. Static pages, without a framework.

```sh
node site/build.mjs        # writes site/out
npx serve site/out         # or any other static server
```

`.github/workflows/site.yml` builds it on each push that touches it, and puts it online from `main`.

| What | Where |
|---|---|
| The chapters | `docs/guide`, as the app and GitHub read them. Nothing is copied. |
| The rest of the text | `text.mjs`, the same shape in both languages |
| The pages, their descriptions and data for search engines | `pages.mjs` |
| Markdown to HTML | `markdown.mjs`. It stops the build at anything it cannot draw. |
| The look | `style.css`, on the app's own `tokens.css` ([DESIGN.md](../DESIGN.md)) |
| The films, their pictures and captions | `media` |
| The fonts | `fonts`: the Latin letters of the app's own Inter and JetBrains Mono, under the same licences (`assets/fonts`) |

`tests/site.test.ts` checks every link, the titles and descriptions, and that both languages say the same things.

## The films and the captures

Made again by one command each, when a screen they show has changed.

`film/` drives the real app on made-up data: the mission of a cloud consultant, with several projects at one client.
Claude Code is played by a stand-in (`film/demo.ts`) that writes to Acta through the same core, so that a film costs
nothing and is the same each time. The site says so.

```sh
npm run build                                          # the app as it is now
npm run film -- tour,notes --only fr --stills /tmp/s   # one picture for each caption, no film: look at them first
npm run film -- tour,notes                             # these films, in both languages; without a name, all of them
node site/film/card.mjs                                # the picture of shared links, after the first film
npm run captures                                       # the pictures of the README, docs/images
```

It runs on Linux (a cloud session does), with ffmpeg, Xvfb and Playwright, which Acta does not depend on. Watch each
film before you commit it.

- `scenes.mjs` says what happens. Names of buttons come from the app's strings: a scene stops when a button goes.
- `captures.mjs` has one line for each capture.
- `camera.mjs` draws the pointer, the camera and the captions over still pictures of the app. The first film is
  `lively` (60 pictures a second, a camera that never quite rests), those of the chapters are `gentle`.
- A film stays in the history of git for good: commit it once, when it is right, and only make again the ones that
  no longer look like the app.
