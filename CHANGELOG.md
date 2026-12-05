# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.2.2] - 2026-12-05

### Added

- `failOnPushError` on the `push` and `commit-and-push` configs. A failed push
  stays a warning by default; with the flag set the run fails with the same
  detail instead of resolving as success. A skipped push stays a skip in both
  modes.
- `pushActiveBranchToUpstream`, `pushCurrentBranch`, `PushResult` and
  `UpstreamPushOutcome` are exported, so a consumer branches on the structured
  outcome instead of matching the message prefix.
- `commitStagedChanges` and `stageChangesAndCommit` return a `CommitResult`
  naming whether a commit was created, its subject and the paths it contains,
  instead of `void` and `true`. The action return values are unchanged.

### Fixed

- A `files`-scoped commit is confined to those paths. The commit now carries a
  pathspec, so a path already staged in the index no longer enters it and stays
  staged for its own unit.
- A `files`-scoped commit with content refuses to run while the index holds
  staged paths outside `files`, naming them instead of silently leaving them out.
  Set `allowUnrelatedStaged: true` to commit only the listed paths.
- A `files`-scoped commit still completes a merge in progress. Git refuses a
  partial commit during a merge, and the run reaches that point only when nothing
  outside `files` is staged, so it commits the index instead.
- `init` reports the real reason a repository path is unusable. A path denied by a
  permission bit, a symlink loop, or an over-long name entry was reported as
  `Repository path does not exist`, which sent the operator looking for a missing
  directory. Only an absent entry keeps that message; every other failure names
  the code the operating system returned, as in
  `Repository path cannot be accessed (EACCES): <path>`.
- The CommonJS type declarations describe the callable entry point. `require`
  returns the pack function at runtime, and the shipped `index.d.cts` described
  the module as an object, so `import register = require("plop-actions-git")`
  followed by `register(plop)` failed with `TS2349` in a TypeScript CommonJS
  project. The declaration is now an `export =` of the call signature intersected
  with every export, and `pnpm types:check` compiles a consumer fixture against
  the built declarations so the shape cannot drift again.

## [0.2.1] - 2026-12-03

### Fixed

- `plop.load("plop-actions-git")` registers the action types again. The
  CommonJS bundle exported the module namespace, and node-plop calls whatever
  module resolution returns, so the pack was handed to a call site that needs a
  function. `require("plop-actions-git")` is now the registration function with
  the action factories and schemas attached. The ESM output is unchanged.
- `init` names the path when the target directory does not exist, instead of
  surfacing `spawn git ENOENT` from the git process it could not start.
- The documented plopfile awaits `plop.load`. It is asynchronous and node-plop
  does not await a promise started inside a plopfile, so the snippet registered
  nothing in time for the first action and a scripted run failed with
  `Invalid action`.

## [0.2.0] - 2026-12-03

### Added

- `init` action: creates the repository on an explicit initial branch
  (`git init -b`, default `main`), optionally stages everything and creates one
  initial commit, and resolves instead of failing when the directory is already
  a repository. Returns `Initialized repository on <branch>`, `Initialized
  repository on <branch> and committed: <message>`, or `Repository already
  initialized: <path>`.
- `init` option `author` (`name`, `email`): writes the commit identity into the
  local config of the repository the action creates, so a generator commits
  without a configured machine identity. Both fields are required together and
  the pair is validated before any repository is created.
- `remote` action: adds a remote (or repoints an existing one) and writes the
  branch upstream (`branch.<name>.remote`, `branch.<name>.merge`) that `push`
  and `commit-and-push` resolve, so one generator can create a repository and
  publish it. It performs no network operation and aborts before writing on a
  detached HEAD. Returns `Configured remote <name> -> <url>; upstream
  <name>/<branch>`, `Updated remote <name> -> <url>; upstream <name>/<branch>`,
  or `Remote <name> already points at <url>; upstream <name>/<branch>`.
- `worktree` action: gives each work unit its own checkout next to the
  invoking one, so several agents or people can edit different parts of one
  project at the same time. `create: true` runs `git worktree add -b <branch>
  <directory> <startPoint>` (with `startPoint` defaulting to `HEAD`) and
  `create: false` attaches an existing branch with `git worktree add
  <directory> <branch>`. A second run on an existing checkout writes nothing
  and resolves, or throws with `skipIfExists: false`. A `directory` inside the
  repository root and a `branch` already checked out elsewhere are refused
  before any write, the second one naming both paths. The action passes neither
  `--force` nor `--detach`, never moves the invoking working tree and never
  removes a worktree. Returns `Created worktree <directory> on branch
  <branch>`, `Added worktree <directory> on branch <branch>`, or `Worktree
  <directory> already exists on branch <branch>`.

### Changed

- `gitCommit` now publishes the active branch to the upstream configured for
  that branch (`branch.<name>.remote` and `branch.<name>.merge`) instead of
  always running `git push origin HEAD`. The remote name and the remote branch
  name are read from git configuration, never assumed, and the branch is pushed
  with an explicit single-ref refspec so no other references are published. The
  push is skipped with a clear warning, and no destination is invented, on a
  detached HEAD, a branch with no configured upstream, a local tracking ref
  (`remote = .`), or a missing remote; the local commit is always preserved.
  This stops the action from pushing to a wrong or invented `origin` when the
  branch tracks a differently named remote or remote branch.
- Development toolchain upgraded to the current majors: `@biomejs/biome` 2.6.9,
  `tsup` 9.0.0, `vitest` 5.1.2 and `typescript` 6.0.3. `biome.json` carries the
  2.x configuration (`assist` import ordering, `linter.rules.preset`, `files.includes`),
  keeps markdown and YAML out of the formatter as before, and now honors
  `.gitignore`. `typescript` stops at 6.x because `tsup` generates declarations
  through a plugin that needs the compiler API TypeScript 7 no longer ships. The
  built output does not change: `dist/index.js` and `dist/index.cjs` are
  byte-identical to the previous build. See
  [ADR 0017](docs/adr/0017-upgrade-the-development-toolchain.md).

## [0.1.1] - 2026-11-24

### Security

Resolved every `pnpm audit` advisory rated `moderate` or higher (20 total:
4 critical, 6 high, 8 moderate). Transitive dev-dependency fixes were applied
with `pnpm audit --fix` (override method), which records the forced
non-vulnerable versions in `pnpm-workspace.yaml`. The single remaining `low`
advisory (esbuild dev-server file read on Windows) is below the fixed threshold
and left untouched.

- **zod** upgraded from `^3.24.2` to `^4.6.6` (production dependency). The fix
  for [GHSA-mrhx-c7xc-m3w5][zod] (high: memory exhaustion while validating
  oversized constrained collections) ships only in the 4.x line; no 3.x patch
  exists. Because `pnpm` overrides do not protect downstream consumers of a
  published package, the declared dependency range was bumped rather than only
  overridden. See _Changed_ for the accompanying code adjustment.
- **handlebars** forced to `^4.7.10` (via `node-plop`): JavaScript injection
  via AST type and via own property (critical), plus the unsafe-inline variant
  (moderate).
- **tinypool** forced to `^2.1.1`/`^2.1.2` (via `vitest`): prototype-pollution
  gadgets escalating to RCE (critical).
- **vitest** / **@vitest/mocker** forced to `^4.1.11`/`^4.1.12`: unauthenticated
  manual mock code injection and path-traversal / arbitrary file read
  (moderate).
- **vite** forced to `^7.3.7` (via `vitest`): files outside `server.fs.allow`
  could be served, and cross-origin script execution (moderate/low).
- **postcss** forced to `^8.5.18`/`^8.5.23` (via `tsup`): path traversal in the
  previous source map (high) and an incomplete earlier fix (moderate).
- **source-map-js** forced to `^1.2.2` (via `tsup`): event-loop denial of
  service (high).
- **nanoid** forced to `^3.3.16`/`^3.3.18` (via `tsup`): non-secure and custom
  generators can loop indefinitely (high).

### Changed

- `formatZodError` now types issue paths as `ReadonlyArray<PropertyKey>` and
  stringifies each segment, matching zod 4's `ZodIssue.path` type
  (`PropertyKey[]`, which includes `symbol`). This keeps the declaration build
  (`tsup` DTS) and tests green after the zod 4 upgrade; the public
  `GitCommitConfig` API is unchanged.

[zod]: https://github.com/advisories/GHSA-mrhx-c7xc-m3w5

## [0.1.0] - 2026-06-11

### Added

- Initial `gitCommit` Plop action: stage, commit, and push to `origin`.
