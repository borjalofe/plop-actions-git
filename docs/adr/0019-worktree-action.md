# 0019. Give each work unit its own checkout

- Status: Accepted
- Date: 2026-11-30
- Introduced by: `c40d5db` (add a worktree action that gives each unit its own checkout)

## Context

The six action types in this pack all operate on one working tree. `init` creates
it, `commit` stages into its index, `push` and `remote` publish the branch it has
checked out, and the two combined actions do the commit and the push in one step.
That is the right contract for a generator that produces one project once.

It stops holding when the same generator produces several independent endpoints
of that project at the same time. Two runs in one checkout share the index and
`HEAD`, so a commit from one run stages and commits the half-written files of the
other, and a branch switch from one run moves the directory the other is still
writing into.

A branch alone does not fix that. `git checkout -b <branch>` names a line of
history but leaves one working directory, so the second unit still has nowhere to
write. The missing piece is a second checkout, which is what `git worktree add`
provides: one branch per directory, each with its own index and `HEAD`, all
sharing one object store.

Three shapes were available: an action that creates and switches branches inside
the invoking working tree, an action that adds a checkout next to it, or leaving
`git worktree add` to the operator.

## Decision

A seventh action type `worktree` adds a checkout next to the invoking one and
does nothing else (`src/lib/git-worktree.ts:112-156`):

- with `create: true`, the default, it runs
  `git worktree add -b <branch> <directory> <startPoint>`
  (`src/lib/git-worktree.ts:146-152`), so the branch and its checkout appear
  together;
- with `create: false` it runs `git worktree add <directory> <branch>`
  (`src/lib/git-worktree.ts:154`) and never reads `startPoint`;
- `--force` and `--detach` are not passed in either mode.

The kind of outcome comes from the library and the message from the action, and
the three strings are frozen by 0008 (`src/worktree-action.ts:52-60`):
`Created worktree <directory> on branch <branch>`,
`Added worktree <directory> on branch <branch>` and
`Worktree <directory> already exists on branch <branch>`.

Why a checkout and not a branch. An action that creates a branch in the invoking
tree reproduces the problem it is meant to solve: after `git checkout -b` there is
still one directory, and every later action of that run writes into whichever
branch was switched to last. `git worktree add` is the only command that gives a
branch a directory, and it does so without touching the one the caller is using.
The decision is therefore about the unit of work, not about naming history: a
branch is a name, a worktree is a place to write.

Why the invoking working tree never moves. Every write in the action is a
`git worktree add` invocation (`src/lib/git-worktree.ts:146-156`). Nothing runs
`checkout`, `switch`, `reset` or `branch -f` in `path`, and both guards run
before the write. The only directory git writes into is `<directory>`, resolved
against `path`, so the branch, the index and the pending files of the calling
repository are the same after the run as before it. That is also what makes the
action safe to combine with `commit` and `push` of the invoking tree: the action
adds state instead of moving state.

Why creation is idempotent. Re-running a generator is normal, which is the same
reason 0015 gave `init` a `skipIfExists`. Both guards read
`git worktree list --porcelain` (`src/lib/git-worktree.ts:70-94`) instead of a
record the action keeps. When the canonical `<directory>` is already registered
on `refs/heads/<branch>`, the action writes nothing and resolves with the
existing-worktree string (`src/lib/git-worktree.ts:129-135`); with
`skipIfExists: false` the same condition throws naming the directory and the
branch. Without that check the second run would be git's own
`already exists` failure, which reports a repeated request as an error.

Why an in-repository directory is refused. A worktree inside the repository root
is untracked content from the outer repository's point of view, with a `.git`
file instead of a directory, so `git add -A` picks up the whole nested checkout.
The staging module of 0006 with `all: true` runs exactly that command, which means
a plausible `directory: ./scratch` would put a second checkout into the parent's
next commit. The guard resolves the repository root with
`git rev-parse --show-toplevel` (`src/lib/git-worktree.ts:57-64`), canonicalizes
both paths so a symlinked temp directory cannot disguise the comparison, and
throws before any write (`src/lib/git-worktree.ts:120-124`). Refusing there is
0010's abort-before-the-effect: the mistake fails before it has a consequence to
clean up.

Why removal is excluded. Removing a worktree destroys uncommitted work in a
directory the generator does not own, and which unit is finished is a judgement
the operator makes after review. The action is also unable to decide it safely:
`git worktree remove` refuses a checkout with modifications or a dirty index, so a
`remove` mode would either fail on the case that matters or need `--force`, which
this record and the issue both exclude. The pack creates state that later steps
consume; deleting it is the operator's step, done with `git worktree remove`
after the branch is merged.

## Alternatives considered

- Add a `branch` action that runs `git checkout -b <branch>` in `path`. It is
  one command and no new concept, but it moves the invoking tree and leaves one
  directory, so two units still cannot run at once. It also silently changes
  what every later action of the run operates on.
- Keep six action types and document `git worktree add` in the README. That is
  the flow 0015 refused to leave to the operator for `git init`: the generator
  stops one step before the thing the run was asked to produce.
- Create the second working directory with `git clone`. A clone copies the
  object store and needs a source that is reachable, a local path or a remote,
  which adds a second repository to configure and push from.
- Answer both guards from a record of the worktrees this action created, for
  example a file in the generated project. It disagrees with git after the first
  manual `git worktree remove` or manual `git worktree add`, and the guards would
  then be wrong in exactly the cases they exist for.
- Accept a directory inside the repository root and let the operator add it to
  `.gitignore`. The generated project has no reason to know that a nested
  checkout exists, and the failure mode is a staged second checkout in the parent
  commit.
- Pass `--force` when the directory or the branch is already taken. It steals
  the branch from the worktree that has it and can discard local modifications,
  which turns a refused request into silent data loss.
- Add a `remove` mode next to `create`. It would have to decide between a failing
  and a forced removal, and the destructive option is the one that makes the mode
  useful.

## Consequences

- One generator run per work unit: each unit has its own directory, branch, index
  and `HEAD`, and two runs can write at the same time without staging each
  other's files.
- The invoking tree keeps its branch and status, so the same run can still
  commit and push there.
- The unit's branch is an ordinary branch of the repository, so `commit`,
  `remote` and `push` work inside the new checkout through the actions that
  already exist.
- A repeated run resolves with the existing-worktree string and writes nothing;
  `skipIfExists: false` turns repetition into an error for flows that want it.
- A `directory` inside the repository root fails, naming the resolved directory
  and the root, before any write and with nothing staged afterwards.
- A `branch` already checked out elsewhere fails naming both paths instead of
  surfacing git's exit code (`src/lib/git-worktree.ts:137-144`).
- Cleanup stays manual and outside the generator: `git worktree remove` per
  directory, plus the branch itself if it is no longer wanted.
- Each unit costs a directory and a branch, and nothing reclaims them
  automatically.
- Because node-plop hands the config of a custom action type to the action
  verbatim, `{{...}}` placeholders in these values are never rendered; the
  generator builds the actions array from the answers, as the README example
  does.
- 0003, 0008, 0010, 0011 and 0015 are unchanged. This adds an action that
  creates a checkout, not a change to how the other six stage, commit or publish.

## Evidence

- `src/lib/git-worktree.ts:112-156`, with `repositoryRoot` (`:57-64`),
  `listWorktrees` (`:70-94`), the in-repository guard (`:120-124`), the
  idempotency guard (`:129-135`), the branch-in-use guard (`:137-144`) and the
  two creation modes (`:146-156`)
- `src/schemas/git-worktree-config.ts:9-17`
- `src/worktree-action.ts:18-29` (config error) and `:52-60` (frozen strings)
- `src/index.ts:68` (registration)
- `test/git-worktree.test.ts`: twelve tests. Both creation modes proven by
  `git worktree list --porcelain` and `git branch --list`, an explicit
  `startPoint`, the `create: false` run that leaves the branch list unchanged,
  the second run that writes nothing and returns the existing-worktree string,
  `skipIfExists: false`, the in-repository refusal with `git add -A` staging
  nothing, the branch-in-use refusal naming both paths, the invoking tree's
  branch and empty status in both modes, and the config error.
- `test/git-actions.test.ts:84-98`: the registry assertion now names seven
  action types.
- `README.md` sections "Give each work unit its own checkout", "Registered
  actions", "Options", "Schema export" and "Requirements".
