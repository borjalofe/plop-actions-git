# 0016. Seed the identity inside the repository the action creates

- Status: Accepted
- Date: 2026-11-29
- Introduced by: `fa40f68` (seed the repository identity from author)

## Context

0015 lets `init` create the repository, and 0006 lets the shared staging module
commit into it. Neither supplies a commit identity. Git reads `user.name` and
`user.email` from the repository config, then the global config, then the
system config, and fails with `empty ident name` when all three are empty. That
failure is correct: the package should not guess who authored a commit.

A generator is a different case from a person at a terminal. It runs on a fresh
container, on CI, or on someone else's machine, and none of those necessarily
carry a configured identity. Requiring the operator to configure one globally
before running a generator leaves the last step of the flow, the commit, blocked
by a setting unrelated to the project being generated.

Three options were available: keep `author` out and let the README requirement
stand, write the identity into the operator's global configuration, or accept an
explicit identity in the action config and write it where it belongs, in the
repository the action is creating.

## Decision

`init` accepts an optional `author` with `name` and `email`
(`src/schemas/git-init-config.ts:9-30`). Both fields are required together: a
missing one is `Invalid init config: <formatZodError>` raised by the schema
before any repository is created, so a partial author cannot leave a
half-seeded repository behind.

The pair is written with `git config user.name <name>` and
`git config user.email <email>` (`src/lib/git-init.ts:73-79`). No scope flag
means the local config of the repository just created, which is the only scope
this action may touch: a generator that rewrites the identity of every later
commit on the machine is doing something the caller never asked for. The action
never passes `--global` or `--system`, and never reads the global identity to
decide anything.

Seeding runs right after `git init` and before the `initialMessage` branch
(`src/lib/git-init.ts:45-46`), for two reasons. It has to precede the initial
commit, or that commit still fails with `empty ident name`. And it has to happen
when no initial commit is requested too, because the following `commit` action
reads the same repository config and is the other way a generator commits.

`author` is applied only on the path that creates the repository. A directory
that is already a repository returns from the `skipIfExists` check before the
seed is reached, so it keeps the identity it has, and `skipIfExists: false`
throws instead. For a repository created here the question "does this overwrite
an identity?" has no reachable case, and that is a property of the design rather
than a guard: a fresh repository carries no local identity, and no other scope is
read or written.

The email field validates the `name@host` shape
(`src/schemas/git-init-config.ts:12-15`) instead of delegating to a strict
address validator. A strict one rejects `generator@localhost`, which is the
address the README documents and a legitimate identity for a machine-local
generator, and git accepts it. The rule still rejects what would fail at commit
time: an empty value, a value without `@`, or one with whitespace.

## Alternatives considered

- Write the identity to the global config. It would make every later commit on
  the machine carry the generator identity, which is a side effect no caller
  authorized.
- Pass `-c user.name=... -c user.email=...` to the commit command. It works for
  the commit `init` creates and stops there: a following `commit` action starts a
  new git invocation with nothing carried over.
- Set `GIT_AUTHOR_*` and `GIT_COMMITTER_*` in the environment. Same limit as the
  previous option, plus it depends on a process-wide mutation that outlives the
  call.
- Require a configured identity and document it. That is the current state and
  the reason this issue exists; the README keeps the requirement for the case
  where `author` is absent.
- Make `name` and `email` independently optional. Git needs both, so a caller
  that supplied one would get a commit failing on the other, one layer away from
  the config that caused it.
- Add `signingKey` or `gpgSign` while the schema is open. Out of scope: signing
  depends on keys the generator cannot invent, and a wrong key fails later and
  less clearly.

## Consequences

- A generator run on a machine with no configured identity can create the
  repository and commit into it.
- The identity stays local to the generated repository, which is also what a
  person would get by running `git config user.name` there.
- The README requirement to have a configured identity now names its exception:
  an action that seeds `author` does not depend on it.
- 0006, 0007 and 0015 are unchanged. This adds a step between creating the
  repository and committing into it, not a new precondition.
- A repository created without `author` behaves exactly as before, including
  git's own diagnostics when the identity is missing.

## Evidence

- `src/schemas/git-init-config.ts:1-34`
- `src/lib/git-init.ts:45-46`, `src/lib/git-init.ts:73-79`
- `src/init-action.ts`
- `test/git-init.test.ts`: identity seeded without a machine identity, local
  scope only with the global config still empty, a following `commit` that
  works, the skip path that leaves an existing identity alone, and both
  validation failures that create nothing.
- `README.md` sections "Create the repository first", "Options", "Schema
  export" and "Requirements".
