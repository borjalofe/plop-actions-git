# 0008. Freeze the action output as a public contract

- Status: Superseded by [0023](0023-keep-the-output-and-expose-the-outcome.md)
- Date: 2026-06-11
- Introduced by: `e580cdc` (implement gitCommit action handler), pinned by `978ce8b` (integration tests)

## Context

An action returns a string that Plop prints. Consumers read that line, and the
tests assert it.

## Decision

The returned strings are part of the public contract: `Committed: <message>`,
`Nothing to commit`, `Pushed to <remote>/<branch>`, `Push skipped: <detail>`,
`Push failed: <detail>` and, on the combined action,
`Committed and pushed to <remote>/<branch>: <message>` or
`Committed; push skipped|failed: <detail>`. The combined action keeps the
`Committed;` prefix because the commit already happened when the push step runs.

## Alternatives considered

- Free-form messages tuned per release: breaks consumers and their snapshots.
- Returning structured objects: an action must return a string to Plop.

## Consequences

- Wording changes are breaking changes, so rewording needs a major release.
- The difference between "committed, push failed" and "commit failed" is carried
  only by that prefix, which makes it load-bearing.

## Evidence

- `src/push-action.ts:32-37`
- `src/git-commit-action.ts:26-38`
- `src/lib/git-push.ts:134-142`
- `test/git-actions.test.ts` (message assertions)
