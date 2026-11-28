# 0009. Push `origin` after committing

- Status: Superseded by [0011](0011-push-the-configured-upstream.md)
- Date: 2026-06-11
- Introduced by: `6902b62` (add push to origin after commit)
- Replaced by: `7f3baf5` (publish the active branch to its configured upstream)

## Context

The first version of the pack existed to run a generator and publish the result
in one step, and `origin` was the only remote it knew.

## Decision

After a successful commit, run `git push origin HEAD`.

## Alternatives considered

- A plain `git push`: honours `push.default`, which may publish more than the
  active branch.
- Requiring an explicit remote per action: friction for the common case.

## Consequences

- `origin` is assumed, so a repository whose upstream has another name, or a
  branch configured against another remote, pushes to the wrong destination.
- `HEAD` can be detached, and then `push origin HEAD` publishes an unnamed ref.
- Both problems are the reason for the replacement record.

## Evidence

- `6902b62`
- `CHANGELOG.md` entry for the breaking change that replaced it
