# 0012. Build the three actions as thin layers over one implementation

- Status: Accepted
- Date: 2026-11-27
- Introduced by: `0d7c700` (separate commit and push actions)

## Context

Users needed to commit without pushing and to push without committing, while the
existing `gitCommit` action combined both and had to keep working.

## Decision

Keep staging and commit in one shared module, config parsing in another and the
push in a third. Each action is a facade that composes them and owns only its
wording: `commit` commits, `push` publishes, `commit-and-push` does both.
`gitCommit` is registered to the same function as `commit-and-push`.

## Alternatives considered

- Duplicating stage and commit per action: three places for the same hook and
  empty-commit rules.
- Removing `gitCommit`: breaks every existing `plopfile`.

## Consequences

- A fix in staging, hooks or empty-commit handling reaches all actions at once.
- Two public names for one behaviour, which the README documents and later
  releases must keep.
- The alias is permanent for as long as the major version stays.

## Evidence

- `src/index.ts:19-24`
- `src/commit-action.ts:22-32`
- `src/git-commit-action.ts:19-29`
- `src/lib/commit-config.ts:8-13`
- `src/lib/git-stage.ts:70-82`
