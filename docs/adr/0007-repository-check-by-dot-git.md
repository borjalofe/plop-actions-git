# 0007. Detect a repository by the presence of `.git`

- Status: Accepted
- Date: 2026-06-11
- Introduced by: `e580cdc` (implement gitCommit action handler)

## Context

A wrong `path` should fail with one clear line before anything is written, not
with a Git error after an attempted write.

## Decision

Check that `path/.git` exists, with `fs.access`, and throw
`Not a git repository: <path>` otherwise. Do not ask Git.

## Alternatives considered

- `git rev-parse --git-dir`: precise for bare repositories too, one more process
  on every action call.
- Trusting the first Git command to fail: the failure arrives after validation,
  which weakens the guarantee that invalid input writes nothing.

## Consequences

- Worktrees pass the check: a linked worktree has a `.git` file, not a directory.
- Bare repositories fail the check although Git works there. That false negative
  is documented in the source comment and accepted, because the pack targets
  working checkouts.

## Evidence

- `src/lib/git-stage.ts:10-16,88-90`
