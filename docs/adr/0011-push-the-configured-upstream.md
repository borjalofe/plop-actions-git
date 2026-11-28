# 0011. Publish the configured upstream of the active branch, softly

- Status: Accepted
- Date: 2026-11-26
- Introduced by: `7f3baf5` (publish the active branch to its configured upstream)
- Supersedes: [0009](0009-push-origin-after-commit.md)

## Context

Assuming `origin` and `HEAD` published the wrong reference in real repositories.
The destination already exists in Git configuration, and the user configured it
deliberately.

## Decision

Read `branch.<name>.remote` and `branch.<name>.merge` for the active branch and
push exactly `refs/heads/<branch>:<merge>`. Never force, never set upstream,
never change configuration. A detached HEAD, a missing upstream, an upstream
pointing at `.`, or a remote that does not exist produce a skipped outcome with
the reason and no invented destination. A push error produces a failed outcome
instead of a thrown error, and the combined action reports it as a warning.

## Alternatives considered

- `git push` with defaults: scope decided by `push.default`, outside the action.
- `--set-upstream`: mutates the user's configuration.
- `--force`: can destroy remote history.

## Consequences

- The push is limited to one reference by construction.
- A missing upstream means the action cannot publish at all and says so.
- After a successful commit, a network failure leaves the commit in place and is
  reported, not rolled back: the caller decides whether that is fatal.

This record is the soft half of the rule stated in 0010: the push reports and
never aborts.

## Evidence

- `src/lib/git-push.ts:64-127` (refspec at line 115)
- `src/lib/git-push.ts:13-15,134-142`
- `CHANGELOG.md` entry for `7f3baf5`
