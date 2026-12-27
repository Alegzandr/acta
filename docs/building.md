# Building Acta from source

You need [Node.js](https://nodejs.org) 24 or later and git, on Windows, macOS or Linux.
No compiler: the native modules come prebuilt.

```sh
npm ci
npm start          # builds and opens the app
npm run dev        # the same, rebuilt on every change
npm run check      # types, lint and tests
```

A development build uses the same data as an installed Acta. **Keep them apart**: set
`ACTA_DEV_KEY_FILE=1` (the key goes to a file, not to your keychain) and give it an empty
folder of its own.

```sh
# macOS: HOME is what moves the data, without it the app opens your real data
mkdir -p "$HOME/acta-dev" && ACTA_DEV_KEY_FILE=1 HOME="$HOME/acta-dev" npm start
# Linux
mkdir -p "$HOME/acta-dev" && ACTA_DEV_KEY_FILE=1 XDG_DATA_HOME="$HOME/acta-dev" npm start
```

```powershell
# Windows
$env:ACTA_DEV_KEY_FILE = "1"; $env:LOCALAPPDATA = "$HOME\acta-dev"; npm start
```

`npm run cli` builds the command line, `dist/cli/acta`, as one executable around Node's
official binary, which it downloads and checks. `npm run memory` measures the memory
of the running app and `npm run perf` its speed. `npm run test:web` checks the web views in a
real Electron.
Packages and releases are described in [releasing.md](releasing.md).
