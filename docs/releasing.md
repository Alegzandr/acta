# Releasing

## Release

1. Set the new version with `npm version <x.y.z> --no-git-tag-version`, add its section
   to `CHANGELOG.md`, commit both, push `main`.
2. Wait for CI and for the release dry run on that commit to be green (see below).
3. Tag that commit of `main` and push the tag:
   ```sh
   git tag v0.1.1
   git push origin v0.1.1
   ```

Nothing else is manual. Versions only go up, and a version is never reused: clients
ignore anything that is not newer than what they run. A version with a pre-release
suffix (`0.2.0-rc.1`) is published as a GitHub pre-release, which installed apps and the
install scripts ignore.

## What the workflow does

`.github/workflows/release.yml`, on a `v*` tag; the job design and its reasons are in
ADR 0004 (Decision, Release workflow).

1. `check`: the tagged commit is an ancestor of `origin/main`, the tag is `v` + the
   version of `package.json`, and the `velopack` package matches the `vpk` the workflow
   installs.
2. `build`, one job per channel (`win-x64`, `osx-arm64`, `osx-x64`, `linux-x64`):
   `npm ci`, then `npm run package` (`scripts/package.mjs`): the app and Electron, the
   command line around Node's binary, the native modules of that system, the licence
   notices, then `vpk pack` with a delta against the previous release. Everything
   downloaded is checked against `package-lock.json` or a hash in the scripts.
3. `collect`, read-only: `SHA256SUMS` over the packages and the two install scripts.
4. `publish`, the only job with write permissions, in the `release` environment:
   verifies against `SHA256SUMS`, attests, creates the draft on the existing tag with
   no target, uploads the four channels and the install scripts, checks what GitHub
   serves (assets and feeds), uploads `SHA256SUMS` last and publishes the release as
   the latest.

If a run fails before the last step, the release stays a draft, invisible to users and
to installed apps: fix the cause and re-run the failed jobs from the Actions page. A
draft left behind is replaced. Once a release is published it is never modified: a
problem found afterwards is fixed by the next version. Never add `--target` or vpk's
`--targetCommitish` back (ADR 0004, v0.1.1).

## Repository settings

Set once, by the repository owner, in the GitHub web interface; all free on a public
repository. The workflow runs without them, but its own checks only catch mistakes:
these settings are the actual barrier (ADR 0004, Consequences).

- **Tag ruleset.** Settings > Rules > Rulesets > New ruleset > New tag ruleset. Name
  `release tags`, enforcement `Active`, target tags matching `v*`, empty bypass list.
  Rules: **Restrict updates**, **Restrict deletions**, **Block force pushes**. A `v*`
  tag can then be created once and never moved or deleted, by anyone. Leave **Restrict
  creations** off: with an empty bypass list it would also stop the tag push that
  starts a release.
- **Immutable releases.** Settings > General > Releases > **Enable release
  immutability**. Once a release is published, its assets cannot be changed, added or
  removed and its tag cannot be moved. Title, notes and the pre-release and latest
  flags stay editable, so yanking (below) still works. The workflow already follows
  the required order: draft, upload everything, publish. Deleting an immutable release
  is possible; its tag name can then never be used again, which matches the rule above.
- **`release` environment.** Settings > Environments > `release` > Deployment branches
  and tags > **Selected branches and tags** > add the tag rule `v*`. The `publish` job,
  the only one with a token that can write, then cannot start from a branch. No
  required reviewers: that would add a manual step. If the environment does not exist,
  the first run that names it creates it without restrictions.
- **Account.** Two-factor authentication on the owner account. Builds are unsigned, so
  whoever can push a `v*` tag controls every install.

## Dry run

The same workflow runs as a dry run on every push to `main` that touches more than
documentation, and on demand. A dry run stops after `collect`: no release, no
attestation, and no job with write permissions in the run.

```sh
gh workflow run release.yml --ref main      # or any branch
gh run watch
gh run download <run-id> --dir dry-run      # the packages of the four channels
```

A dry run packages the current version, whatever it is, then uses the packages on the
runner, except for `osx-x64` (`scripts/ci/update.mjs`):

- `rust`: the released 0.7.0 is installed, makes its data, and takes this build's
  package as its own updater would. Acta must start, import the data, export `acta`, and
  leave the old database and key as they were.
- `latest`: the latest published release is installed and given a topic, then takes this
  build from a local feed. Acta must become it with no question, open the same database and
  still have the topic. Skipped when this version is the latest already.
- `electron`: this build is installed, finds a higher version on a local feed, and must
  become it with no question. On macOS the bundle's signature is checked after the
  update, on Windows Acta is then uninstalled and the data must stay.

Locally: `npm run package`, with `dotnet tool install -g vpk --version 1.2.161` and, on
Linux, squashfs-tools. The result is in `releases/<channel>/`. The versions of `vpk` and
of the `velopack` package are always equal: bump them together.

## Verify a release

```sh
gh release view v0.1.1                               # assets of four channels, not a draft
gh release download v0.1.1 --dir check && cd check
sha256sum -c SHA256SUMS
gh attestation verify Acta-win-x64-Setup.exe --repo Alegzandr/acta
```

Then on a machine with the previous version installed: start Acta, it restarts as the
new version within a few seconds (an ordinary start may wait up to about 7 seconds for
the window: 2 for the check, 5 for the download). On a clean machine: run the install one-liner from
`docs/install.md`. Both are what the update end-to-end workflow below does on GitHub's runners.

## Update end to end

Once a release is published, `.github/workflows/update-e2e.yml` proves the update from
the real feed, on disposable runners. It never runs on its own and only reads.

```sh
gh workflow run update-e2e.yml --ref main -f from=0.8.0
```

It installs `from` as the install scripts do, starts it, and waits for the latest release
to take its place: the same checks as `latest` in the dry run, with GitHub's feed.

## Yank a bad release

Installed apps from 0.1.4 on read the feed of the release GitHub marks as latest
(`releases/latest/download/`); older ones look at the ten most recent published,
non-pre-release releases. Both update to a higher version only. To stop clients from updating to a bad
version, hide it:

```sh
gh release edit v0.1.1 --prerelease      # hidden from apps and from the install scripts
# or remove it entirely; keep the tag so the number is never reused:
gh release delete v0.1.1 --yes
```

`releases/latest` then points at the previous release again, so new installs get that
one. Clients that already updated stay on the bad version, because Acta never
downgrades: fix forward and release the next patch version as soon as possible. Its
delta is built against the latest visible release, and clients on the yanked version
take the full package.
