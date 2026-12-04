# 0022. Confine a files-scoped commit to its paths

- Status: Accepted
- Date: 2026-12-04
- Introduced by: the commit carrying this record, `docs(adr): record how a scoped commit is confined`

## Context

A commit scoped with `files` staged those paths and then committed the index:

```ts
await runGit(["add", "--", ...normalizeFiles(config.files)], { ... });
await runGit(["commit", "-m", message], { ... });
```

The `add` was scoped and the commit was not. The only index check was whether the
index held anything at all, so any path already staged before the action ran
entered the same commit. A caller committing one work unit could find another
unit's staged change inside it, which breaks the invariant that a unit commit
contains exactly what it names. The mechanism is the one the scaffold commit
`e580cdc` shipped and nothing has narrowed it since: a scoped `add` followed by an
unscoped `commit`. Issue #56 records the request.

## Decision

Two mechanisms run together.

The commit carries the pathspec: `git commit -m <message> -- <files>`. Confinement
becomes a property of the command instead of a promise about the index, so an
entry outside `files` cannot enter the commit even if something staged it.

Because confinement is silent on its own, the same run refuses to proceed when the
index holds staged paths outside `files`. It reads `git diff --cached --name-only
-z`, compares that set with the same listing restricted to the pathspec, and throws
an error that names the extras and says how to accept them. `allowUnrelatedStaged:
true` accepts them and still commits only the listed paths.

Emptiness is evaluated against the pathspec, so a staged path outside `files` never
masquerades as content for the scoped commit and the `skipEmpty` contract keeps its
meaning.

`all: true` is untouched. It asks for the whole index, so it is neither confined nor
prechecked, and the README states that contrast.

A merge in progress is the one state where a pathspec commit is impossible: git
rejects `commit -- <paths>` with "cannot do a partial commit during a merge". The
scoped run reaches that state only after proving nothing outside `files` is staged,
so it commits the index instead, which produces the same commit content and keeps
completing a merge that worked before this record. If the opt-out accepted foreign
staged paths, the conflict is real and the run refuses with a message that names
them and points at `all: true` or at unstaging.

## Discarded alternatives

- **Assert a clean index and keep the plain commit.** It refuses more than the
  invariant requires, because an unrelated staged path blocks a scoped commit
  until the caller unstages it by hand, and it still cannot commit a subset.
- **Unstage the extras first.** It mutates state the action does not own, loses
  the caller's staging, and a failure between the two git calls leaves the index
  modified with nothing to recover it.
- **Return a structured result instead of throwing.** It reports the problem
  without confining anything, and it would only move the defect from the commit
  to the caller, who now has to interpret an outcome the action could have
  refused itself.
- **Stash around the commit.** It moves the caller's work to a place the caller
  does not expect, with the same partial-failure problem.

## Consequences

- A previously staged path outside `files` stays staged and stays out of the
  commit.
- The default refusal is a behaviour change: a caller that relied on committing a
  subset while the index held extras now gets an error naming those paths. That is
  the invariant the issue asks for, and `allowUnrelatedStaged: true` restores the
  previous acceptance while keeping the confinement.
- `git commit -- <paths>` takes the content of those paths from the working tree
  rather than from the index. That does not widen what lands in the commit here,
  because the same run re-stages exactly those paths immediately before the
  commit: a file listed in `files` was already committed whole-file before this
  change, so partial staging of a listed path was never preserved to begin with.
  What remains unmodelled is a concurrent writer changing one of those files
  between the two git processes.
- The refusal happens after staging, so a refused run leaves the listed paths and
  the extras staged and creates no commit. The tests pin that state instead of
  claiming a clean index.
- When the listed paths have nothing to stage, the run resolves as empty before any
  confinement question is asked, so a staged bystander is not named there. Nothing
  is included and nothing is silently dropped, but a caller debugging it sees an
  emptiness message rather than a list of the paths it should have committed.
- A merge in progress commits the index rather than a pathspec, so the confinement
  argument of this record does not apply to the merge commit itself; the precheck
  is what keeps foreign staged paths out of that call.

## Evidence

- `test/git-commit.test.ts` pins the confined commit, the refusal naming every
  bystander, the opt-out, the whole-file content of a listed path, the emptiness
  case where only foreign paths are staged, the `commit` entry point, the merge in
  progress, and the `all: true` contrast.
- `src/lib/git-stage.ts` holds the precheck and the emptiness check,
  `src/lib/git-commit.ts` the pathspec commit, and
  `src/schemas/git-commit-config.ts` the new option.
