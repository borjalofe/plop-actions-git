# 0003. Validate every action config with Zod before touching Git

- Status: Accepted
- Date: 2026-06-11
- Introduced by: `45e9c56` (add zod schema for gitCommit action config)

## Context

Action config arrives from a `plopfile` as untyped JavaScript. Invalid input must
not reach the repository, and the consumer needs to know which key is wrong.

## Decision

Describe each action config with a Zod schema. `files` and `all: true` are
mutually exclusive; `path` defaults to `process.cwd()`, `verbose` to `false` and
`skipEmpty` to `true`. Reformatted issues become `key: message` strings prefixed
with the action name, and validation runs before any repository check or write.

## Alternatives considered

- Static types only: erased at runtime for JavaScript consumers.
- Hand-written checks: duplicated per action and easy to drift.
- Letting Git reject bad input: errors arrive after a partial write.

## Consequences

- `zod` is a runtime dependency of the package.
- One schema serves `commit`, `commit-and-push` and the `gitCommit` alias, so the
  contract cannot diverge between them.
- Adding a config key means changing the schema, the exported type and the README
  together.

## Evidence

- `src/schemas/git-commit-config.ts:3-14`
- `src/schemas/git-push-config.ts:1-11`
- `src/lib/commit-config.ts:14-31`
- `src/lib/zod-error.ts:1-7`
