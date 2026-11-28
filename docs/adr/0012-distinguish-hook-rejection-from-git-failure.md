# 0012. Distinguish a hook rejection from a Git failure

- Status: Accepted
- Date: 2026-11-27
- Introduced by: `ada4125` (report actionable commit hook failures)
- Revised by: `fac1fe3` (capture the configured hook lookup in verbose mode)

## Context

Git prints nothing of its own when a hook exits non-zero, so a failed commit is
ambiguous. Claiming "the hook rejected your commit" when Git itself refused is
misleading, and the recovery steps differ.

## Decision

Attribute the failure to the hook only when three conditions hold: the output
contains no `fatal:` or `error:` line issued by Git, the exit code is non-zero,
and an executable `pre-commit` exists at `core.hooksPath` (absolute, or relative
to the repository) falling back to `.git/hooks`. Otherwise report a plain Git
failure with its own recovery steps. The `core.hooksPath` lookup is always
captured, never streamed, even in verbose mode.

## Alternatives considered

- Always blame the hook: wrong message for genuine Git errors.
- Never blame the hook: drops the actionable guidance that motivates the feature.
- Parsing specific Git messages: brittle across versions and locales.

## Consequences

- The message can be wrong in one direction: a hook that prints a line starting
  with `error:` is reported as a Git failure. That false negative is accepted.
- One extra `git config --get` per failed commit, captured so the configured path
  is never echoed to the terminal.
- Hook output is preserved verbatim after the headline and recovery block.

## Evidence

- `src/lib/git-commit.ts:5-7,14-41,43-79`
- `src/lib/run-git.ts:6-11` (`capture` rationale)
