# 0006. Treat "nothing to commit" as a result, not a failure

- Status: Accepted
- Date: 2026-06-11
- Introduced by: `e580cdc` (implement gitCommit action handler)

## Context

Generators run often when the working tree did not change. Aborting a whole Plop
run for an empty commit is worse than resolving cleanly, but a pipeline may want
the strict behaviour.

## Decision

`skipEmpty` defaults to `true` and answers `false` instead of throwing. The state
is checked twice: the working tree before staging, and the index after staging.
With `skipEmpty: false` both cases throw, with distinct messages.

## Alternatives considered

- Always fail on an empty commit: costs the common generator case.
- Always skip silently: hides a `files` pattern that matches nothing in CI.

## Consequences

- Two extra Git processes per commit (`status --porcelain` and `diff --cached`).
- The second check catches patterns that produce no staged change.
- A hook that removes the staged changes between the check and the commit still
  fails at commit time, because the state is not re-read after the hook runs.

## Evidence

- `src/lib/git-stage.ts:92-112`
- `src/commit-action.ts:28-32`
