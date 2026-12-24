# Building Acta from source

You need [Node.js](https://nodejs.org) 24 or later and git, on Windows, macOS or Linux.
No compiler: the native modules come prebuilt.

```sh
npm ci
npm start          # builds and opens the app
npm run dev        # the same, rebuilt on every change
npm run check      # types, lint and tests
```

A development build uses the same data as an installed Acta. To keep them apart, set
`ACTA_DEV_KEY_FILE=1` (the key goes to a file, not to your keychain) and point
`XDG_DATA_HOME` (Linux) or `LOCALAPPDATA` (Windows) at an empty folder.

`npm run cli` builds the command line, `dist/cli/acta`, as one executable around Node's
official binary, which it downloads and checks. `npm run memory` measures the running app.
Packages and releases are described in [releasing.md](releasing.md).
