# Architecture decision records

One record per decision the code carries. Records are numbered in the order the
decisions were taken, not in the order they appear in the source: the date and the
commit named in each record come from the repository history, and a record that
replaced an earlier one says so and keeps the old one in place.

Format is a reduced [MADR](https://adr.github.io/madr/): status, date, context,
decision, discarded alternatives, consequences and evidence.

Status values used here:

- `Accepted`: the decision is in the repository and still governs the code.
- `Superseded`: the decision was replaced; the replacing record is named.
- `Proposed`: the decision exists in an open pull request only. No record is in
  that state today.

| # | Date | Decision | Status |
| --- | --- | --- | --- |
| [0001](0001-dual-package-output.md) | 2026-06-11 | Ship the package as dual CJS and ESM | Accepted |
| [0002](0002-pre-commit-through-a-hook-runner.md) | 2026-06-11 | Run the repository pre-commit check through a hook runner | Superseded by 0014 |
| [0003](0003-config-contract-with-zod.md) | 2026-06-11 | Validate every action config with Zod before touching Git | Accepted |
| [0004](0004-git-as-an-external-process.md) | 2026-06-11 | Drive Git as an external process | Accepted |
| [0005](0005-two-output-modes-in-the-git-helper.md) | 2026-06-11 | Keep two output modes in the Git helper | Accepted |
| [0006](0006-empty-commit-is-a-result.md) | 2026-06-11 | Treat "nothing to commit" as a result, not a failure | Accepted |
| [0007](0007-repository-check-by-dot-git.md) | 2026-06-11 | Detect a repository by the presence of `.git` | Accepted |
| [0008](0008-action-output-is-a-public-contract.md) | 2026-06-11 | Freeze the action output as a public contract | Superseded by 0023 |
| [0009](0009-push-origin-after-commit.md) | 2026-06-11 | Push `origin` after committing | Superseded by 0011 |
| [0010](0010-abort-before-the-effect-report-after.md) | 2026-06-11 | Abort before the local effect, report after it | Accepted, amended by 0023 |
| [0011](0011-push-the-configured-upstream.md) | 2026-11-26 | Publish the configured upstream of the active branch, softly | Accepted |
| [0012](0012-actions-as-thin-layers.md) | 2026-11-27 | Build the three actions as thin layers over one implementation | Accepted |
| [0013](0013-distinguish-hook-rejection-from-git-failure.md) | 2026-11-27 | Distinguish a hook rejection from a Git failure | Accepted |
| [0014](0014-pre-commit-without-a-hook-runner.md) | 2026-11-28 | Run the repository pre-commit check from a versioned Git hook | Accepted |
| [0015](0015-create-the-repository-instead-of-requiring-it.md) | 2026-11-29 | Create the repository instead of requiring it | Accepted |
| [0016](0016-seed-the-identity-in-the-created-repository.md) | 2026-11-29 | Seed the identity inside the repository the action creates | Accepted |
| [0017](0017-upgrade-the-development-toolchain.md) | 2026-11-30 | Upgrade the development toolchain and stop at TypeScript 6 | Accepted |
| [0018](0018-declare-the-upstream-as-branch-configuration.md) | 2026-11-30 | Declare the upstream of a generated repository as branch configuration | Accepted |
| [0019](0019-worktree-action.md) | 2026-11-30 | Give each work unit its own checkout with a worktree action | Accepted |
| [0020](0020-make-the-entry-point-callable.md) | 2026-12-03 | Make the package entry point a callable action pack | Accepted, amended by 0024 |
| [0021](0021-publish-with-trusted-publishing.md) | 2026-12-03 | Publish from the workflow with trusted publishing | Accepted |
| [0022](0022-confine-a-files-scoped-commit.md) | 2026-12-03 | Confine a files-scoped commit to its paths | Accepted |
| [0023](0023-keep-the-output-and-expose-the-outcome.md) | 2026-12-04 | Keep the printed line and expose the structured outcome | Accepted |
| [0024](0024-type-the-callable-commonjs-entry-point.md) | 2026-12-04 | Type the callable CommonJS entry point | Accepted |
| [0025](0025-release-from-a-version-bump-on-main.md) | 2026-12-06 | Release from a version bump on main | Accepted |

0010 states the rule that explains why 0003, 0006, 0007, 0008 and 0013 throw while
0011 reports: the commit is the only local effect, so nothing before it warns and
nothing after it aborts. 0023 keeps that rule and makes the after half configurable,
because a consumer that must not read a failed publication as a green run needs a
strict mode.

## Where the ordering comes from

Two decisions share 2026-06-11 because they were taken on the scaffold day; within
that day they are ordered by the commit that introduced them:

| Commit | Record |
| --- | --- |
| `d80708c` scaffold with pnpm and typescript | 0001 |
| `c95a565` add biome and lefthook configuration | 0002 |
| `45e9c56` add zod schema for gitCommit action config | 0003 |
| `a529894` add git spawn helper | 0004, 0005 |
| `e580cdc` implement gitCommit action handler | 0006, 0007, 0008 |
| `6902b62` add push to origin after commit | 0009, 0010 |
| `7f3baf5` publish the active branch to its configured upstream | 0011 |
| `0d7c700` separate commit and push actions | 0012 |
| `ada4125` report actionable commit hook failures | 0013 |
| `58129ce` run the pre-commit hook from a versioned git hook | 0014 |
| `ef8ba29` add an init action that creates a repository | 0015 |
| `fa40f68` seed the repository identity from author | 0016 |
| `7104b1c` upgrade the development toolchain to the current majors | 0017 |
| `3853580` add a remote action that makes a repository publishable | 0018 |
| `c40d5db` add a worktree action that gives each unit its own checkout | 0019 |
| `37ae23a` confine the commit and refuse unrelated staged paths | 0022 |
| `4394dca` fail the run on a push error when asked | 0023 |
| `7a0db1e` return a structured result from the commit call | 0023 |
| `c77b0e4` type the callable CommonJS entry point | 0024 |
| `d81c405` guard the artifact and release a version bump | 0025 |

## Adding a record

Write the new record with the next free number, append it to the table with the
commit that introduced it, and never renumber existing records. A decision that
replaces another is a new record: the old one changes status to `Superseded`, and
the new one names it.

A record found later, whose decision predates records already published, is the one
exception: either it is added with the next free number and says in its own context
that it was recognised afterwards, or the set is renumbered before it is merged.
After a merge, renumbering is not an option, because external links and review
history point at those numbers.
