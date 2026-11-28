# 0005. Keep two output modes in the Git helper

- Status: Accepted
- Date: 2026-06-11
- Introduced by: `a529894` (add git spawn helper)
- Revised by: `ada4125` (add `capture` for the commit phase)

## Context

`verbose` must show Git's output as the user would see it in a terminal, but a
failed commit needs the same text as data for the error message.

## Decision

When `verbose` is set and no capture is requested, spawn with `stdio: "inherit"`
and capture nothing. Otherwise spawn with pipes, re-emit each chunk to the
matching stream when `verbose` is set, and accumulate it. A `capture` flag forces
the second path even in verbose mode, which is how the commit phase keeps the
hook output.

## Alternatives considered

- Always pipe and re-emit: changes how interactive output looks and breaks the
  historical behaviour.
- Always inherit: loses the diagnostics the commit error depends on.

## Consequences

- Two code paths to maintain, and one comment in the helper calls the inherit
  path historical, so it is deliberate rather than accidental.
- Every caller that needs the text must pass `capture: true` explicitly.
- Streaming and capture read the same chunks, so hook output is neither lost nor
  duplicated.

## Evidence

- `src/lib/run-git.ts:3-12,31-50,52-93`
- `src/lib/git-commit.ts:94` (the commit call that requests capture)
