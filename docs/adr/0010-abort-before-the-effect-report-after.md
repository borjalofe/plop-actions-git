# 0010. Abort before the local effect, report after it

- Status: Accepted, amended by [0023](0023-keep-the-output-and-expose-the-outcome.md)
- Date: 2026-06-11
- Introduced by: `6902b62` (add push to origin after commit), which both committed
  and warned on a failed push
- Governs: 0003, 0006, 0007, 0008, 0013 on the strict side; 0011 on the soft side

## Context

A generator run has one local effect: the commit. Everything before it either
produces that commit or does not, and a run that fails there has changed nothing
the user can inspect. Everything after it happens when the repository already
moved, and the run cannot pretend otherwise.

## Decision

A failure aborts the action only when the commit does not exist yet. Invalid
config, a path that is not a repository, an empty tree with `skipEmpty: false`,
and a commit rejected by Git or by a hook all throw, with recovery steps for the
last case. Every failure after the commit is created returns an outcome and is
reported, never thrown: the combined action prints a warning and keeps the
`Committed;` prefix. The asymmetry is deliberate in both directions, so no commit
failure is degraded to a warning and no push failure is promoted to an exception.

## Alternatives considered

- Throwing on a failed push: aborts a generator after a network blip, when the
  commit is already in the repository and nothing can undo it.
- Warning on a failed commit: the run looks successful while nothing was
  committed, which is the failure mode a generator user is least able to notice.
- Returning structured results for both: an action must return a string to Plop,
  so the distinction has to survive in the text (see 0008).

## Consequences

- The two halves are implemented differently on purpose: the commit path throws,
  the push path returns `PushResult` and `UpstreamPushOutcome` with `skipped`
  distinguishing "never attempted" from "attempted and failed".
- A new step placed before the commit inherits the abort rule; a new step placed
  after it inherits the reporting rule. That inheritance is the point of having
  the rule written down.
- The caller cannot branch on the failure programmatically, only on the message,
  which is why the wording in 0008 is load-bearing.

## Evidence

- `src/lib/git-stage.ts:77-82,88-111` (validation, repository check, empty cases)
- `src/lib/git-commit.ts:96-100` (commit failure throws)
- `src/lib/git-push.ts:74-77,122,141` (push failure returns, never throws)
- `src/lib/run-git.ts:19-23` (`RunGitFailure`, the signal the commit path converts)
- `src/push-action.ts:32-37`, `src/git-commit-action.ts:26-38` (both report)
