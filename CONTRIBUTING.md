# Contributing

This repository holds each release of ICOR Planner as published: the source as it ships, one snapshot per release. The plugin is developed in a private repository, so a pull request here is read as a suggestion and, if taken, carried over by us with credit. Bugs and ideas are welcome as issues. Everything in this repository is under the
PolyForm Shield License 1.0.0 (see `LICENSE`), held by Paperless Movement,
S.L. Contributions come in under the same terms as the project, the PolyForm
Shield License 1.0.0, with a DCO sign-off on every commit: what comes in is
licensed exactly as what goes out. There is no contributor licence agreement
to sign. Changes contributed from outside before 0.25.4 keep their MIT
notice in `NOTICE-mit.md`.

## Sign your commits

Every commit needs a Developer Certificate of Origin sign-off
(https://developercertificate.org, version 1.1): `git commit -s` adds the
`Signed-off-by: Your Name <you@example.com>` line. The sign-off says you
wrote the change, or have the right to submit it, under the PolyForm Shield
License 1.0.0. Pull requests with unsigned commits are not merged.

The name in the sign-off is the name you go by on GitHub: a real name or a
consistent pseudonym, as long as it is yours and not misleading. Anonymous
sign-offs are not accepted. If you do not want your own email address in
the history, use GitHub's private no-reply address (Settings, Emails, "Keep
my email addresses private"). The sign-off, the name and the address become
part of this repository's public git history, are copied into every fork
and clone, and cannot be removed afterwards (Developer Certificate of
Origin 1.1, clause (d)). Decide what you put in before you sign.

### Keep your email address private

Before you open a pull request, turn on two settings on GitHub
(Settings, Emails): "Keep my email addresses private" and "Block command
line pushes that expose my email". Then commit and sign off with the
no-reply address GitHub shows there. Here is why. When a pull request is
squash-merged, GitHub writes the merge commit under the email address your
account uses for changes made on the website: your primary address, unless
"Keep my email addresses private" is on. The address you committed with
does not carry over. Git history is public, copied into every fork and
clone, and cannot be changed afterwards, so choose the address before you
open the pull request.

## Before you open a pull request

- Open an issue first for anything bigger than a small fix, so the shape is
  agreed before the work.
- One issue per pull request, and keep it small. A pull request that is
  readable in one pass gets merged; one that mixes concerns gets bounced
  with a `too-big` label.
- Add or update tests for the behaviour you change.
- The code lives in `src/`: plain JavaScript modules, one per part of the
  plugin (`src/views/board.js`, `src/sources/todoist.js`, …), with
  `src/main.js` as the entry. `main.js` is built from them by esbuild
  (`esbuild.config.mjs`): run `npm install` once, then `npm run build`
  after a change, and commit `main.js` with the source. The same source
  always builds the same `main.js`; `npm run check-build` says whether the
  committed one is current.
- Styles live in `src/planner.css` and `src/projects.css`. `styles.css` is
  built by the same `npm run build`. The INKLINE kit in `vendor/ik-kit.css`
  is the theme's file: never edit it here.
- `src/icor-kit/` is the ICOR kit (`IcorKit`: the vault's schema, a type's
  folder, the colours, the settings page, Context), copied from ICOR Objects
  by `node kit/sync.mjs <this repo>`: never edit it here.
  `test/icor-kit.verify.mjs` fails when it differs from the kit version it
  names.
- Code that runs while `main.js` loads (a constant built from another, a
  class that extends one) may only use what is declared above it in the
  bundle: a name another module reads at load lives in `src/constants.js`.
  `npm run lint` checks it (`scripts/check-load-order.mjs`), with the
  source's names (every name declared or imported) and the plugin
  directory's CSS rules on the built `styles.css`; it must pass.
- Run the gate locally and paste its output into the pull request:
  `npm run gate` (build, lint, then the tests on the built `main.js`).
- Do not bump the version. Leave `manifest.json`, `package.json` and
  `versions.json` alone, and do not edit `CHANGELOG.md`: we bump the version
  and write the changelog at release, on our own cadence. A pull request
  that bumps the version is bounced.
- No new runtime dependency without an issue that agrees to it first.
- Say so in the description if the change touches credentials, a network
  host, a spawned process, a workflow file or a dependency. Those get a
  security read before the review.

## How a change ships

Contributors do not push to `main`; every outside change arrives as a pull
request. Merging a pull request ships nothing: releases are cut from a
version tag by the maintainer, never from a push to `main`, so your change
reaches members with the next tagged release.

## Forks and new projects

The Obsidian directory encourages developers to collaborate on fewer
high-quality projects, so a change that fits this plugin belongs here as a
pull request.

The Obsidian Community directory does not list forks: its Developer policies
state that "Forks are not allowed in the Community directory unless" the fork
"has received explicit written approval from the original author in a
publicly verifiable way" or the original author has been unreachable with no
update for at least 6 months, and that "If your project diverges from
existing options, it should not be a fork. Start fresh with a new repository
and your own code." So a project that diverges from this plugin ships under
its own plugin id and its own name, never `icor-for-life-planner` or
"ICOR Planner": the id is unique to this entry and its Owner, the
name is covered by `TRADEMARK.md`, and the PolyForm Shield licence grants you
the code, not the listing and not the name.

## Security

For a security problem, use the process in `SECURITY.md` instead of a public
issue or pull request.
