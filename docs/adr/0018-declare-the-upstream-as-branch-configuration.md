# 0018. Declare the upstream as branch configuration

- Status: Accepted
- Date: 2026-11-30
- Introduced by: `3853580` (add a remote action that makes a repository publishable)

## Context

0011 decided that the push actions publish the active branch to the destination
git already records for it: `branch.<name>.remote` and `branch.<name>.merge`.
That decision is the reason `push` has no destination option and the reason a
branch without an upstream is skipped with a warning instead of being sent to a
guessed `origin/<same name>`.

The decision left one case open. 0015 lets `init` create a repository, and 0006
lets the shared staging module commit into it, so a generator can produce a
repository with commits in it. That repository has no remote and no branch
configuration at all, which means `push` has nothing to resolve and resolves
`Push skipped: no upstream configured for branch <name>`. The flow stops one
step before the thing the requester asked for: "poder generar un proyecto y
publicarlo".

Three places could hold the missing destination:

- the action config of the push, as `remote` and `ref` options;
- the remote alone, leaving the branch without an upstream and letting the push
  fall back to it;
- the branch configuration git already has, written by an action whose job is
  exactly that.

## Decision

A sixth action type `remote` writes the destination into the branch
configuration (`src/lib/git-remote.ts:52-82`):

- `git remote add <name> <url>` when the remote does not exist,
  `git remote set-url <name> <url>` when it exists with a different URL, and no
  write when it already points at the URL, reported as such;
- `git config branch.<branch>.remote <name>` and
  `git config branch.<branch>.merge refs/heads/<branch>` on every run.

`push` and `commit-and-push` are not modified. `src/lib/git-push.ts` is untouched
except for exporting `currentBranch`, which the remote action reuses so that
"HEAD is detached" has one implementation rather than two. After `remote`, the
existing resolver finds `branch.<branch>.remote = <name>` and
`branch.<branch>.merge = refs/heads/<branch>` and publishes
`<name>/<branch>` through the same single-ref refspec it always used
(`src/lib/git-push.ts:117`). That is the proof that this contract is
configuration and not a new code path: nothing in the publishing code knows the
action exists.

The branch is resolved before any write (`src/lib/git-remote.ts:55-60`). On a
detached HEAD the action throws instead of adding a remote and then failing to
name a branch, which is 0010's abort-before-the-effect rule applied to the only
local effects this action has. `branch` can be passed explicitly, and then the
HEAD is not consulted.

Nothing here contacts the network. `git remote add` and `git remote set-url`
write configuration and nothing else: the action never fetches, never pushes,
never validates that the URL is reachable and never parses a host. An
unreachable URL is a later push failure with git's own diagnostics, which is
where a reachability problem belongs.

0011 survives unchanged and governs `push`. It said the push must not invent or
change a destination, and it still does not: the action that changes
configuration is a different action with an explicit `url` in its config, and
`push` keeps refusing to configure anything.

## Alternatives considered

- Add `remote` and `ref` options to `push`. It would let one action configure and
  publish, but two sources of truth for the destination (`branch.<name>.merge`
  and the option) can disagree, and every later `push` would have to decide which
  one wins. It changes an existing contract instead of adding a new action.
- Make `push` run `git push -u` when no upstream is configured. It invents a
  destination, which 0011 rejected, and it makes a failed network operation the
  moment configuration is written.
- Add the remote only (`git remote add`) and let `push` fall back to
  `origin/<same name>`. That is the guess 0009 was superseded for.
- Run `git branch --set-upstream-to`. It requires the remote-tracking ref to
  exist, so it fails on a repository that has never fetched, which is exactly the
  fresh-repository case this exists for.
- Write the URL into a file the package reads at push time. It duplicates git's
  own configuration and breaks for anyone using the repository outside the
  generator.
- Create the repository on the host. That is a network and credential operation
  outside the package, and it stays the operator's step.

## Consequences

- One generator run can create a repository, configure where it publishes, commit
  and push, which is the flow the requester described.
- The destination lives where git looks for it, so a later `git push` in the same
  repository, by hand or in CI, goes to the same place.
- `push` keeps its contract and its warnings. A branch with no upstream still
  skips with a warning; the difference is that the pack now has an action that
  can supply one.
- The action can repoint an existing remote, so a generator rerun against an
  existing directory changes the remote URL. It reports which of the three cases
  happened, and the same URL is a no-op.
- A detached HEAD now fails with an actionable message naming the condition and
  the `branch` option that avoids it, before the repository is touched.
- 0003, 0008, 0010 and 0011 are unchanged. This adds a configuration action, not
  a new publishing path.

## Evidence

- `src/schemas/git-remote-config.ts`
- `src/lib/git-remote.ts:52-82`, `src/lib/git-push.ts:22` (the exported
  `currentBranch`)
- `src/remote-action.ts`, `src/index.ts` (registration and exports)
- `test/git-remote.test.ts`: the three remote outcomes, both upstream keys read
  back with `git config --get` and nothing pushed, a custom name and branch, the
  detached-HEAD abort that leaves no remote and no config, the config error, and
  the end-to-end run of `init`, `remote` and `commit-and-push` into a bare
  directory.
- `test/git-actions.test.ts`: the registry assertion now names six action types.
- `README.md` sections "Configure the remote and publish", "Options", "Schema
  export" and "Requirements".
