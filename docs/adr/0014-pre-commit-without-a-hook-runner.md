# 0014. Run the repository pre-commit check from a versioned Git hook

- Status: Accepted
- Date: 2026-11-28
- Introduced by: `58129ce` (run the pre-commit hook from a versioned git hook)
- Merged by: `8e46104` (merge of pull request #20)
- Supersedes: [0002](0002-pre-commit-through-a-hook-runner.md)

## Context

Record 0002 introduced a hook runner for a single Biome command, and the command
was resolved through `pnpm`. Once `node_modules` diverged from the lockfile, the
commit path entered pnpm's dependency handling, which aborted without a TTY or
started an install, so commits failed before lint ran (#15). Biome resolves
`--staged` itself, so the runner's staged-file templating was never needed
either.

## Decision

Version a two-line hook at `.githooks/pre-commit` that executes
`./node_modules/.bin/biome check --staged --no-errors-on-unmatched --files-ignore-unknown=true`,
and activate it through `core.hooksPath`. The `prepare` script and a new
`hooks:install` script both run `git config core.hooksPath .githooks`. Remove
`lefthook`, its `allowBuilds` entry, `lefthook.yml` and the lockfile entries.

## Alternatives considered

- Keeping the runner with a local binary path: fixes #15 but keeps the dependency,
  the install step and a configuration format for one command.
- A hook in `.git/hooks`: versioned by hand per clone, so it drifts.
- Husky: same class of dependency, no capability this repository uses.

## Consequences

- Commit lint no longer passes through a package manager, so the #15 failure mode
  disappears by construction instead of being avoided.
- Lost: banner and summaries, per-command globs, parallel commands and
  `lefthook run`.
- Activation is a local Git setting written by the install step; a clone that
  skips lifecycle scripts needs `pnpm hooks:install`.
- The hook needs `node_modules` in that clone, the same assumption the runner
  made.

## Evidence

- `.githooks/pre-commit`
- `package.json` (`prepare`, `hooks:install`, `devDependencies`)
- `pnpm-lock.yaml` diff: 100 lines removed, none added
