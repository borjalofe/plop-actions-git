# 0002. Run the repository pre-commit check through a hook runner

- Status: Superseded by [0014](0014-pre-commit-without-a-hook-runner.md)
- Date: 2026-06-11
- Introduced by: `c95a565` (add biome and lefthook configuration)
- Removed by: `58129ce` (run the pre-commit hook from a versioned git hook)

## Context

On the scaffold day the repository needed staged-file linting before every
commit, and a hook written by hand means owning the staged-file list and its
quoting.

## Decision

Add `lefthook` as a development dependency with a `lefthook.yml` whose only
command runs
`pnpm biome check --staged --no-errors-on-unmatched --files-ignore-unknown=true {staged_files}`
over the glob `*.{js,ts,json,yml,yaml,md}`, installed from the `prepare` script
with `lefthook install`.

## Alternatives considered

- A hand-written `.git/hooks/pre-commit`: not versioned, recreated per clone.
- Husky: same class of dependency, no benefit for a single command.
- No hook, CI only: feedback arrives after the commit exists.

## Consequences

- An extra binary and an install step in every clone.
- The command is resolved through `pnpm`, so a `node_modules` that does not match
  the lockfile makes the commit fail before any lint runs. That is the defect
  later reported as #15.
- Nothing in the repository uses the runner's glob templating, parallelism or
  `lefthook run`, so the dependency gates one command.

## Evidence

- `lefthook.yml` as introduced by `c95a565`
- `package.json` (`devDependencies`, `prepare`) at `c95a565`
