# 0004. Drive Git as an external process

- Status: Accepted
- Date: 2026-06-11
- Introduced by: `a529894` (add git spawn helper)

## Context

The pack acts inside the user's repository, with the user's configuration,
credentials and hooks. Any divergence from what their own `git` does is a bug
they cannot explain.

## Decision

Execute `git` with `spawn` and argument arrays from a single helper. No Git
library, no shell string interpolation, and no reimplementation of Git
behaviour.

## Alternatives considered

- `simple-git`: a wrapper over the same binary, one more layer to trust.
- `isomorphic-git`, `nodegit`: reimplement Git semantics, so hooks, credential
  helpers and `core.hooksPath` stop matching the user's environment.

## Consequences

- Hooks, aliases and credential helpers behave exactly as in a manual commit.
- `git` must exist in `PATH`; absence surfaces as a spawn error.
- Output is parsed as text, so wording changes in Git can affect diagnostics.

## Evidence

- `src/lib/run-git.ts:1,27-58`
