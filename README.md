# plop-actions-git

PlopJS action pack for git initialization, remotes, parallel checkouts, commits and pushes, with the steps available separately: `init` to create the repository, `remote` to configure where it publishes, `worktree` to give each work unit its own checkout, `commit` to stage and create a commit, `push` to publish the active branch to its configured upstream, and `commit-and-push` to keep the combined flow.

Inspired by [plop-pack-git-init](https://github.com/crutchcorn/plop-pack-git-init), which covers only repository creation. The `init` action here matches that scope, and the remote, worktree, commit and push actions extend it so one generator can create the repository, point it at a remote, hand out a checkout per unit, commit into it and publish it.

## Built with

[![Built with Gentle-AI](https://raw.githubusercontent.com/Gentleman-Programming/gentle-ai/main/docs/assets/brand/built-with-gentle-ai.png)](https://github.com/Gentleman-Programming/gentle-ai)

![Node.js](https://img.shields.io/badge/Node.js-339933?logo=nodedotjs&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)
![Plop](https://img.shields.io/badge/Plop-generator-blue)
![Zod](https://img.shields.io/badge/Zod-3E67B1?logo=zod&logoColor=white)
![Vitest](https://img.shields.io/badge/Vitest-6E9F18?logo=vitest&logoColor=white)
![Biome](https://img.shields.io/badge/Biome-60A5FA?logo=biome&logoColor=white)
![pnpm](https://img.shields.io/badge/pnpm-F69220?logo=pnpm&logoColor=white)
![GitHub Actions](https://img.shields.io/badge/GitHub_Actions-2088FF?logo=githubactions&logoColor=white)

## Problem

`plop-pack-git-init` covers "create a repo". After generators write files into a vault or project, I still had to stage, commit, and push by hand, and when the output was a new directory, create the repository first. That break in the flow is exactly where Plop should finish the job.

## Who uses it

- Me, from vault / Plop tooling
- Anyone installing the package from npm

## Scope

**Includes:** Plop actions `init` (create the repository on an explicit initial branch, with an optional initial commit and an optional identity), `remote` (create or repoint a remote and write the upstream of the active branch), `worktree` (give each work unit its own checkout next to the invoking one), `commit` (stage and commit, never push), `push` (publish the active branch to its configured upstream, never commit), `commit-and-push` (both steps) with the `gitCommit` compatibility alias, Zod schema exports, CI + security release automation.

**Does not include:** fail-hard push; push-side upstream options (no action runs `push -u`, discovers a host, or invents a destination); creating the repository on a host; force push; credential handling; switching, moving or removing an existing checkout (no action runs `git worktree move` or `git worktree remove`).

## How to run it

### Install

```bash
pnpm add plop-actions-git
# or
npm i plop-actions-git
```

### Usage

```js
module.exports = async function (plop) {
  await plop.load("plop-actions-git");

  plop.setGenerator("example", {
    prompts: [{ type: "input", name: "name", message: "Note name" }],
    actions: (answers) => [
      {
        type: "add",
        path: "notes/{{name}}.md",
        template: "# {{name}}\n",
      },
      {
        type: "commit-and-push",
        path: process.cwd(),
        message: `docs: add ${answers.name} note`,
        files: `notes/${answers.name}.md`,
      },
    ],
  });
};
```

The package registers through one function, and both module systems hand it over
directly: `plop.load("plop-actions-git")` inside a plopfile, `const register =
require("plop-actions-git")` in CommonJS, or `import register from
"plop-actions-git"` in ESM, the last two called as `register(plop)`. The action
factories and the configuration schemas hang off the same function, so
`require("plop-actions-git").initAction` resolves as well. All three are typed:
the shipped declarations describe the CommonJS value as callable, so
`import register = require("plop-actions-git")` followed by `register(plop)`
compiles in a CommonJS TypeScript project, and the named properties keep their
types on the same value.

The `await` in the example is not decoration. node-plop awaits the plopfile
function but not a promise started inside it, and `plop.load` is asynchronous:
without the `await`, the action types are still being registered when the first
action of a run is resolved, and a scripted run reports `Invalid action` for
`init`. Measured against the installed node-plop, registration lands about 110 ms
after the plopfile returns, which an interactive prompt usually hides and a
script does not.

node-plop renders `{{name}}` placeholders for its own actions only. A config value
of a custom action type, such as `message` or `files` here, reaches the action
verbatim: measured against the installed node-plop, a config `{ value: "{{name}}" }`
arrived with the placeholder intact, while `actions: (answers) => [...]` received
the resolved answer. A placeholder in these values therefore arrives literally and
the staging step fails on a path that does not exist. Build the values from the
answers, as above; a config with literal values works the same way when the values
are already known.

### Registered actions

| Action | Stages | Creates a commit | Pushes |
|--------|--------|------------------|--------|
| `init` | `all`, only with `initialMessage` | only with `initialMessage` | never |
| `remote` | never | never | never |
| `worktree` | never | never | never |
| `commit` | `files` or `all` | yes | never |
| `push` | never | never | yes |
| `commit-and-push` | `files` or `all` | yes | yes |
| `gitCommit` | `files` or `all` | yes | yes |

`push` only publishes commits that already exist; pending working-tree changes are ignored. `gitCommit` is kept for existing generators and behaves exactly like `commit-and-push`. `init` never re-initializes a directory that is already a repository unless you set `skipIfExists: false`. `remote` writes configuration only: it records the remote and the branch upstream, never contacts the host, and leaves a remote that already points at the URL untouched. `worktree` only adds a checkout: it never moves the invoking working tree, never removes a worktree, and passes neither `--force` nor `--detach`.

### Create the repository first

```js
{
  type: "init",
  path: "./output",
  initialBranch: "main",
  initialMessage: "Initial commit",
  author: { name: "Plop Generator", email: "generator@localhost" },
}
```

With `author` the pair is written into the config of the repository this action
creates, local scope only. The generator then commits without depending on a
configured machine identity, and the user's global configuration is never read
or written.

Without `initialMessage` the action only creates the repository and returns
`Initialized repository on main`, leaving the first commit to a following
`commit` or `commit-and-push` action:

```js
[
  { type: "add", path: "./output/package.json", template: "{}\n" },
  { type: "init", path: "./output" },
  { type: "commit", path: "./output", message: "Initial commit", all: true },
]
```

### Commit specific file(s)

```js
{
  type: "commit",
  path: process.cwd(),
  message: "docs: add contact note",
  files: "notes/contacto.md",
}
```

`files` accepts a string or an array of strings. The commit contains exactly those paths: it carries a pathspec, so a path already staged in the index is not swept into it. The same options apply to `commit-and-push` when you need the push step too. The commit action never pushes: it does not read `branch.<name>.remote` and does not touch remotes.

### Commit everything pending

```js
{
  type: "commit",
  path: process.cwd(),
  message: "chore: sync generated files",
  all: true,
}
```

This runs `git add -A` before committing.

### Push only, without committing

```js
{
  type: "push",
  path: process.cwd(),
}
```

The push action never stages and never creates a commit, even when the working tree has pending changes. It publishes the branch's configured upstream and resolves with a warning when there is no destination (missing upstream, detached HEAD, missing remote) instead of inventing one.

### Configure the remote and publish

A repository created by `init` has no remote and no upstream, so `push` has
nothing to resolve. The `remote` action records both, and the same run can then
publish:

```js
[
  { type: "add", path: "./output/package.json", template: "{}\n" },
  {
    type: "init",
    path: "./output",
    initialMessage: "Initial commit",
    author: { name: "Plop Generator", email: "generator@localhost" },
  },
  { type: "remote", path: "./output", url: "git@github.com:owner/project.git" },
  { type: "commit-and-push", path: "./output", message: "feat: initial output", all: true },
]
```

`remote` runs `git remote add` when the remote does not exist and
`git remote set-url` when it exists with a different URL, then writes
`branch.<branch>.remote` and `branch.<branch>.merge` so the push actions resolve
that destination. It makes no network call and does not validate that the URL is
reachable: an unreachable URL fails later, at push time, with git's own
diagnostics.

`name` defaults to `origin` and `branch` defaults to the current branch. On a
detached HEAD the action throws before writing anything, instead of adding a
remote and then failing to name a branch.

### Give each work unit its own checkout

Two agents editing different endpoints of one project cannot share a single
working tree. `worktree` adds another checkout of the same repository on its
own branch and leaves the invoking one exactly where it is:

```js
plop.setGenerator("crud endpoint", {
  prompts: [{ type: "input", name: "unit", message: "Endpoint name" }],
  actions: (answers) => [
    {
      type: "worktree",
      path: "./output",
      directory: `../output-${answers.unit}`,
      branch: `crud/${answers.unit}`,
      startPoint: "main",
    },
    // the generator now writes into ../output-<unit>
  ],
});
```

Config values of a custom action type reach the action verbatim, as
[Usage](#usage) explains: node-plop does not render placeholders inside them.
Build the actions array from the answers, as above; a config with literal values
works the same way when the values are already known.

`create: true` (the default) runs `git worktree add -b <branch> <directory>
<startPoint>`, so the branch and its checkout appear together, and
`startPoint` defaults to `HEAD`. To attach a branch that already exists, use
`create: false`: it runs `git worktree add <directory> <branch>` and ignores
`startPoint`. A relative `directory` is resolved against `path`, and both the
returned message and `git worktree list` report that resolved location.

Two guards run before anything is written, and both read
`git worktree list --porcelain`:

- a `directory` inside the repository root is refused, because a worktree there
  looks like untracked content to git and a following `commit` with `all: true`
  would stage it;
- a `branch` already checked out in another worktree is refused naming both
  paths, instead of surfacing git's bare exit code.

The run is idempotent: when `directory` already holds a worktree of this
repository on `branch`, nothing is written and the action returns the
existing-worktree message. `skipIfExists: false` turns that case into an error
instead. The action only ever adds a checkout, so it passes neither `--force`
nor `--detach`, never moves the invoking working tree and never removes a
worktree.

## Options

The `init` action accepts:

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `path` | `string` | `process.cwd()` | Directory to initialize as a repository |
| `initialBranch` | `string` | `main` | First branch, passed to `git init -b` |
| `initialMessage` | `string` | — | When set, stage everything and create the initial commit |
| `author.name` | `string` | — | Commit name written to the new repository's local config |
| `author.email` | `string` | — | Commit address, `name@host`, written to the local config |
| `skipIfExists` | `boolean` | `true` | Resolve instead of failing when `path/.git` already exists |
| `verbose` | `boolean` | `false` | Stream git output to the terminal |

Both `author` fields are required together and are validated before anything is
created, so a partial author fails as `Invalid init config: ...`. The pair goes
through `git config user.name` and `git config user.email` inside the new
repository, without `--global` or `--system`, and only on the path that creates
it: a directory that is already a repository keeps the identity it has.

`init` returns `Initialized repository on <branch>`, `Initialized repository on <branch> and committed: <message>`, or `Repository already initialized: <path>`.

The `commit`, `commit-and-push` and `gitCommit` actions accept the same options:

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `path` | `string` | `process.cwd()` | Repository path |
| `message` | `string` | required | Commit message |
| `files` | `string \| string[]` | — | Stage only these paths |
| `all` | `boolean` | — | Stage all changes with `git add -A` |
| `allowUnrelatedStaged` | `boolean` | `false` | With `files`, commit the listed paths even when the index holds other staged paths |
| `failOnPushError` | `boolean` | `false` | Fail the run when the push fails; ignored by `commit`, which never pushes |
| `verbose` | `boolean` | `false` | Stream git output to the terminal |
| `skipEmpty` | `boolean` | `true` | Resolve instead of failing when there is nothing to commit |

Provide either `files` or `all: true`. They are mutually exclusive.

A `files`-scoped commit is confined to those paths. The commit carries a pathspec,
so anything else sitting in the index stays out of it and stays staged for its own
unit. Confinement is silent by itself, so once the scoped commit has content the
same run instead refuses when the index holds staged paths outside `files`, names
them, and asks you to commit or unstage them; `allowUnrelatedStaged: true` accepts
them and commits only the listed paths. When the listed paths have nothing to
stage, there is nothing to confine and the run resolves as empty (`Nothing to
commit`, or the `skipEmpty: false` failure) without touching the index. `all: true`
holds the opposite contract on purpose: it stages everything and commits the whole
index, so neither confinement nor that check applies. A merge in progress commits
the index instead of carrying a pathspec, because git refuses a partial commit
during a merge; the run only reaches that point with nothing staged outside
`files`.

The `push` action accepts only:

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `path` | `string` | `process.cwd()` | Repository path |
| `failOnPushError` | `boolean` | `false` | Fail the run when the push fails instead of resolving with a warning |
| `verbose` | `boolean` | `false` | Stream git output to the terminal |

The `remote` action accepts:

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `path` | `string` | `process.cwd()` | Repository path |
| `name` | `string` | `origin` | Remote name written to the repository config |
| `url` | `string` | required | Remote URL, written verbatim |
| `branch` | `string` | current branch | Branch whose upstream is written |
| `verbose` | `boolean` | `false` | Stream git output to the terminal |

`remote` returns `Configured remote <name> -> <url>; upstream <name>/<branch>`,
`Updated remote <name> -> <url>; upstream <name>/<branch>`, or
`Remote <name> already points at <url>; upstream <name>/<branch>`.

The `worktree` action accepts:

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `path` | `string` | `process.cwd()` | Repository path; a relative `directory` resolves against it |
| `directory` | `string` | required | Where the new checkout lands |
| `branch` | `string` | required | Branch the new checkout holds |
| `create` | `boolean` | `true` | Create the branch together with the checkout |
| `startPoint` | `string` | `HEAD` | Commit the new branch starts from, read only when `create` is `true` |
| `skipIfExists` | `boolean` | `true` | Resolve instead of failing when the checkout already exists |
| `verbose` | `boolean` | `false` | Stream git output to the terminal |

`worktree` returns `Created worktree <directory> on branch <branch>`,
`Added worktree <directory> on branch <branch>`, or `Worktree <directory>
already exists on branch <branch>`.

`push` returns `Pushed to <remote>/<remote-branch>` on success and `Push skipped: ...` or `Push failed: ...` when it resolves without publishing. The combined actions return `Committed and pushed to ...` on success, `Committed; push skipped/failed: ...` on soft warnings, and `Nothing to commit` when `skipEmpty` resolves an empty run.

A failed push is a warning by default, because the branch has already been
committed and a generator that publishes on a best-effort basis should not stop.
Consumers that must not read a failed publication as success (CI, release
pipelines) set `failOnPushError: true`: the run then throws an error carrying
exactly the text the warning would have carried. A skipped push is not a
failure in either mode, since nothing was attempted.

A thrown error also means the structured outcome is unreachable through the
return value. `pushActiveBranchToUpstream` and `pushCurrentBranch`, with the
`UpstreamPushOutcome` and `PushResult` types, are exported from the package for
callers that need to branch on `ok`, `skipped` and `detail` themselves.

## Pre-commit hooks

The `commit`, `commit-and-push` and `gitCommit` actions run through real
`git commit`, so git executes configured hooks itself (`pre-commit` first)
and honors `core.hooksPath`. The commit step never runs
`--no-verify` and never implements a manual hook runner; a commit accepted
through a hook behaves exactly like a commit without hooks.

When git rejects the commit during the hook, the action fails with the hook's
output and the recovery steps:

```text
git commit was rejected by the pre-commit hook (exit code 1).

Fix the hook issues, inspect git status, re-stage any files the hook modified, then run the gitCommit action again.

<hook stdout and stderr diagnostics>
```

A `git commit` failure that git itself raises without a hook rejection reports
the git diagnostics and generic recovery steps instead of claiming the hook
rejected the commit. The recommended recovery is to fix the reported issues
and rerun the action; `--no-verify` is never the suggested fix.

`verbose: true` keeps the live streaming of git output to the terminal and
reports the same actionable error. The standalone `push` action does not create
a commit and does not execute pre-commit hooks.

## Push behavior

The `push` action and the combined actions publish only the active branch to the
upstream destination configured for that branch. They read the destination from
git itself:

```bash
remote=$(git config --get branch.<current>.remote)
merge=$(git config --get branch.<current>.merge)   # e.g. refs/heads/<remote-branch>
git push "$remote" "refs/heads/<current>:$merge"
```

The remote name and the remote branch name are never assumed: a branch that
tracks `upstream`, `forgejo`, or `github`, or whose remote branch has a
different name, is published to exactly that destination. The explicit
single-ref refspec means no other references are pushed regardless of your
`push.default`. The action never forces and never changes your git
configuration.

The push is skipped with a clear warning, and no destination is invented, when:

- the combined actions see nothing to commit (`skipEmpty`) and skip the push
  before staging anything;
- `HEAD` is detached (no branch to publish);
- the active branch has no configured upstream (`branch.<name>.remote` /
  `branch.<name>.merge`);
- the branch tracks a local ref (`remote = .`);
- the configured remote does not exist.

If the push itself fails (network, rejection), the action resolves with a
warning instead of failing the generator. In every skip or failure case the
local repository is preserved: commits from the commit action are kept and the
push action leaves HEAD untouched.

## Schema export

```ts
import {
  gitCommitConfigSchema,
  gitInitConfigSchema,
  gitPushConfigSchema,
  gitRemoteConfigSchema,
  gitWorktreeConfigSchema,
} from "plop-actions-git";

const initResult = gitInitConfigSchema.safeParse({
  path: "./output",
  initialBranch: "main",
  initialMessage: "Initial commit",
  author: { name: "Plop Generator", email: "generator@localhost" },
});

const result = gitCommitConfigSchema.safeParse({
  path: process.cwd(),
  message: "feat: add generator output",
  all: true,
});

const pushResult = gitPushConfigSchema.safeParse({
  path: process.cwd(),
});

const remoteResult = gitRemoteConfigSchema.safeParse({
  path: "./output",
  url: "git@github.com:owner/project.git",
});

const worktreeResult = gitWorktreeConfigSchema.safeParse({
  path: "./output",
  directory: "../output-user-create",
  branch: "crud/user/create",
});
```

## Requirements

- `git` 2.28 or newer in `PATH`, the first version that accepts `git init -b`
- Git user identity configured (`user.name`, `user.email`) whenever a commit is created, including `init` with `initialMessage`, unless the action that creates the repository seeds it with `author`; no action reads or writes global or system configuration
- The active branch has an upstream configured (`git push -u <remote> <branch>` once, `git branch --set-upstream-to`, or the `remote` action) when you expect push to succeed

## Review expectations

A change can leave runtime behavior identical and still deserve a careful read, because a wrong value there is hard to notice after publication.

- Configuration and metadata edits are reviewed as medium risk even when nothing executes differently: repository identity fields in `package.json` (`repository`, `bugs`, `homepage`), workflow files, hook configuration, build configuration.
- A source change that alters an exported contract (actions, options, messages) additionally needs a differential run against the previous commit, so an unrequested change in a sibling command shows up.
- Anything touching credentials, permissions, stored data or delivery is high risk regardless of its size.

A pull request for a configuration or metadata change carries its own evidence:

- a search showing the previous value is gone from the tracked tree;
- a readback of the new value, parsed rather than eyeballed;
- the full check suite and the pre-commit hook passing.

## Decisions

**Why publish to the configured upstream instead of `git push origin HEAD`?**

The branch already records where it should go (`branch.<name>.remote` and
`branch.<name>.merge`). Honoring it works for clones whose remote is
`forgejo` / `github` or whose remote branch has a different name, and it avoids
pushing to a wrong or invented `origin/<same-name>` destination. A branch with
no upstream gets a warning and a local commit, not a silent push to a guessed
remote.

**Why `skipEmpty` default `true`?**

Generators often run when the working tree did not change. Failing the whole Plop run for "nothing to commit" is worse DX than resolving cleanly.

**Why warning on push failure instead of fail-hard?**

Commit already happened. Aborting the generator after a network blip strands the user mid-flow, so the warning is the default. CI that needs strict push sets `failOnPushError: true` and gets the same detail as a thrown error; ADR 0023 explains why the flag is opt-in and why the structured outcome is exported beside the message.

**Why does `remote` write branch configuration instead of adding options to `push`?**

The destination already has a home in git: `branch.<name>.remote` and
`branch.<name>.merge`. Writing those two keys keeps one resolver and one
meaning, so `push` stays a publisher that never changes configuration, which is
what ADR 0011 decided and this action leaves untouched. Passing `remote` and
`ref` to `push` instead would make one action configure and publish at the same
time, and the same branch would carry two answers about where it goes. Recorded
as [ADR 0018](docs/adr/0018-declare-the-upstream-as-branch-configuration.md).

**Alternatives considered:** husky-only hooks (do not help Plop mid-generator); GitHub Action for commit (wrong layer); `simple-git` vs `child_process` (pack uses explicit git CLI for transparency).

The decisions above, and the ones the code carries without a README entry, are
recorded as [architecture decision records](docs/adr/) in the order they were
taken.

## Trade-offs and limitations

The branch must have an upstream configured for the push to run: the `remote`
action writes it from a URL you pass, and no action runs `push -u`, discovers a
host or creates the repository there. A failed push is a warning by default and
an error with `failOnPushError: true`, so the same action serves an interactive
generator and a pipeline, and the package still optimises interactive
generators first.

## Evidence of quality

```bash
pnpm install        # builds the package
pnpm hooks:install  # activates the versioned git hook
pnpm check          # lint + test + build
```

The pre-commit hook is `.githooks/pre-commit`, a two-line script that runs
`biome check --staged` on the staged files. Activation is explicit:
`pnpm hooks:install` sets `core.hooksPath`, and no install step writes git
configuration here.

The package is consumed from the registry: `pnpm add plop-actions-git` or
`npm i plop-actions-git`. The published artifact is the build in `dist/`, and
`prepare` runs `pnpm build` for a working copy of this repository, so it needs
the development toolchain a consumer does not have. A git URL install is not
supported.

Also: Vitest, Biome, GitHub Actions (CI, CodeQL, audit, Dependabot, release with npm provenance).

## Lessons learned

Security-release automation (Dependabot → patch bump → changelog → publish) taught me to separate "bot security release" from "human feature release" so provenance and tags do not double-fire.

## Next steps

1. Optional explicit `remote` / `ref` config to override the branch upstream.
2. Optional opt-in to create the upstream (`push -u`) when none is configured.

## Development

Development needs Node 22.18 or newer, the floor `tsup` 9 and `vitest` 5 impose. The published package still supports Node 20, which is what `engines.node` and the build target declare, so that floor lives here instead of in `package.json` ([ADR 0017](docs/adr/0017-upgrade-the-development-toolchain.md)).

```bash
pnpm install
pnpm check
pnpm lint
pnpm test
pnpm build
```

## GitHub Actions

| Workflow | Trigger | Purpose |
|----------|---------|---------|
| `CI` | push/PR to `main` | lint, test, build |
| `Security audit` | push/PR + weekly | `pnpm audit` fails on high/critical |
| `Dependency review` | pull requests | blocks PRs that add vulnerable deps |
| `CodeQL` | push/PR + weekly | static analysis for TypeScript/JavaScript |
| `Release` | GitHub Release published | verify tag and that it is on `main`, `pnpm check`, publish to npm |

Dependabot opens weekly PRs to update dependencies and the action versions the
workflows pin, after a cooldown of 7 days for minor and patch updates and 30 days
for majors. The action bumps arrive as one grouped PR for minor and patch, and as
individual PRs for majors, so a major never hides inside an unrelated group.

### Security releases (automated)

When a **Dependabot security PR** is merged to `main`:

1. `Security release prepare` checks author, advisory signals, and that `pnpm audit` improved.
2. Opens a review PR (`security-release/x.y.z`) with patch bump + CHANGELOG **Security** section.
3. Merge triggers `Security release publish` (tag, GitHub Release, npm).

Manual feature releases still use the `Release` workflow (GitHub Release UI).

### Releasing to npm (manual)

1. Bump `version` in `package.json` and open the matching `## [X.Y.Z]` section
   in `CHANGELOG.md`.
2. Commit, push to `main`, create GitHub Release with matching `vX.Y.Z` tag. The
   workflow refuses a tag whose commit is not on `main`.
3. `Release` workflow runs `pnpm check` and publishes with [npm provenance](https://docs.npmjs.com/generating-provenance-statements)
   through npm [trusted publishing](https://docs.npmjs.com/trusted-publishers): the
   job trades its GitHub OIDC token for a short-lived publish credential, so the
   repository stores no npm token ([ADR 0021](docs/adr/0021-publish-with-trusted-publishing.md)).
   A local `pnpm publish` runs the same checks through `prepublishOnly` instead of
   trusting the last local run.
4. Configure the trusted publisher once on the npm package page, under Settings
   and then **Trusted publishers**, adding a GitHub Actions publisher with exactly
   these fields:
   - Repository: `borjalofe/plop-actions-git`
   - Workflow filename: `release.yml`
   - Environment: leave it empty. The workflow declares no environment, and a
     binding that named one would refuse this job.

   Add a second publisher with the same repository and environment, and workflow
   filename `security-release-publish.yml`, because the security release pipeline
   publishes from its own workflow. A package may hold up to ten trusted
   publishers and an upload is authorized when any of them matches, so the two
   entries form one allowlist; neither replaces the other.

   A publish can only start from one of those two workflows in this repository,
   which is the cost of holding no token. After the first trusted-publishing
   release succeeds along each path, delete the `NPM_TOKEN` repository secret.

Enable **Dependabot alerts** and **Code scanning** under repository Settings → Code security.

## License

MIT
