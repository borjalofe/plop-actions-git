# 0015. Create the repository instead of requiring it

- Status: Accepted
- Date: 2026-11-29
- Introduced by: `ef8ba29` (add an init action that creates a repository)

## Context

Every action in this pack begins by asserting `path/.git` exists and throwing
`Not a git repository: <path>` otherwise. That precondition is 0007, and it holds
for `commit`, `push` and both combined actions because each one operates on a
repository that already exists.

A generator is the opposite case. It writes files into a directory that may not
be a repository yet, and requiring the operator to run `git init` by hand before
the generator leaves the flow broken exactly where Plop is supposed to finish it.
The package this one takes its inspiration from, `plop-pack-git-init`, exists
only to cover that first step.

Three options were available: keep the precondition and tell users to initialize
by hand, generalize the precondition for every action, or invert it inside a new
action that creates what the others require.

## Decision

Add an `init` action whose whole purpose is to create the repository, and keep
the 0007 precondition untouched for the other actions. The inverse check lives in
the action (`src/lib/git-init.ts:33-38`) and never in the shared staging module,
because generalizing it would change what "not a repository" means for four
actions that must never create one as a side effect. The precondition stays
true where it already was: an action that is not `init` still refuses to run
outside a repository, so a wrong `path` still fails before anything is written.

The action runs `git init -b <initialBranch>` (`src/lib/git-init.ts:41`) instead
of plain `git init`. Choosing the branch explicitly makes the result independent
of the machine's `init.defaultBranch`, which is the one behavior the default
branch cannot inherit: a generator that produces the same output everywhere
cannot depend on a global setting. The default is `main`.

When `initialMessage` is present the first commit goes through the shared staging
module (`src/lib/git-init.ts:49-53`) with `skipEmpty: false`, so there is one
staging path rather than a second commit implementation, and a requested commit
that cannot be created fails instead of resolving as "nothing to commit".

`skipIfExists` mirrors `skipEmpty` from 0006: re-running a generator is normal, so
an existing repository resolves with `Repository already initialized: <path>` and
touches nothing. Set to `false`, the same condition throws naming the path.

The cost is a Git floor: `init -b` needs 2.28. It is stated in the README
requirements instead of being discovered on an older machine.

## Alternatives considered

- Generalize the precondition: every action would probe for `.git` and, absent
  it, create the repository. That makes `commit` able to create a repository as
  an unrequested side effect of a typo in `path`, which 0007 exists to prevent.
- Detect the repository with `git rev-parse --git-dir` here: precise for bare
  repositories and worktrees, but it would make this action disagree with the
  other four about what a repository is. One check, one meaning.
- Inherit the machine's default branch: fewer moving parts, and the result would
  differ between machines, which is what the action is meant to remove.
- Reuse `stageChangesAndCommit` with `skipEmpty: true`: an empty directory with
  `initialMessage` would resolve as `Nothing to commit`, reporting success for a
  commit that does not exist.

Discarded from the inspiration, deliberately:

- Rejecting with bare strings instead of `Error`, which loses the stack and the
  type the caller can handle.
- The copy-pasted failure message (`index.js:48`), which reports a commit
  failure as `git add exited with <code>`.
- The missing `'error'` listener on `spawn`, which leaves the promise unsettled
  forever on a machine without `git` in `PATH`. Here the helper rejects.
- Passing `'-m "Initial commit"'` as one argument (`index.js:42`), whose subject
  keeps the quotes without `shell` and loses them with it. The message reaches
  git as its own argument here, so both output modes produce the same subject.

## Consequences

- A generator can create, fill, commit and publish a project in one run.
- `init` is the only action allowed to write git metadata where none exists, and
  0007 keeps its meaning for the rest.
- The package now requires Git 2.28 or newer.
- Re-running `init` is safe by default and reports what it did not do.
- Identity seeding and remote configuration remain out of scope: a repository
  created here needs a configured identity for the commit, and has no upstream.

## Evidence

- `src/lib/git-init.ts:33-53`
- `src/schemas/git-init-config.ts`
- `test/git-init.test.ts`
