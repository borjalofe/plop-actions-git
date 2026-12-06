# 0025. Release from a version bump on main

- Status: Accepted
- Date: 2026-12-06
- Introduced by: `68a282c` (extract a version's notes from the changelog) and
  `d81c405` (guard the artifact and release a version bump)

## Context

Every version published so far was published because a person decided to publish
it. `release.yml` listens for `release: published`, so the sequence was always the
same: create a tag and a GitHub Release by hand, then let the workflow publish.
0.2.0 could not be published that way at all and had to be uploaded from a
machine, and 0.2.2 needed a second attempt. Trusted publishing removed the
credential problem, not the trigger problem: a human still had to remember.

Two facts make that memory the wrong mechanism.

`dist/` is ignored by Git (`git ls-files dist` is empty) and only exists inside a
build. Nothing committed says whether the artifact changed, so `main` can move
while the published version stays behind with no signal anywhere.

The two cases are opposite and both are real. PR #65 deduplicated `esbuild` and
`rollup` without changing a byte of `dist`, so publishing it would have shipped
identical code under a new number with nothing for a consumer to gain. A source
change without a version bump is the reverse: a real difference that nobody would
publish until someone noticed.

## Decision

A push to `main` decides both questions, in `ci.yml`, without asking anyone.

The guard builds the pushed commit and its first parent and compares the two
`dist` trees byte for byte. When they differ and `package.json` still reports the
same version, the job fails and names the version and both commits.

Both builds run in the same working directory, never in a second checkout or a
worktree. No sourcemap in `dist` carries an absolute path today, so two directories
would compare equal by luck; building in place removes the class of difference
instead of relying on the observation.

A changed version is the release signal. The second job requires the changelog
section for that version, runs the full check, creates the annotated tag and the
GitHub Release whose body is exactly that section, then publishes to npm with
provenance. Both jobs are restricted to `push` on `refs/heads/main`, and
`contents: write` is granted to the job. This change therefore adds no write
permission to a `pull_request` run: that level stays the repository default, and the
workflow declares nothing above it.

`release.yml` is untouched. A human release still publishes, and still refuses a
tag whose version disagrees with `package.json` or that is not on `main`.

## Why publishing happens inside the new job

The obvious delegation, creating the release and letting `release.yml` publish it,
cannot work. `release.yml` skips a release authored by `github-actions[bot]`, and
that guard exists for a good reason: `security-release-publish.yml` creates its own
release and must not publish twice. Even without the guard, a tag and a release
created with `GITHUB_TOKEN` do not start another workflow. So the new job publishes
in the same run, following the shape `security-release-publish.yml` already proved.

## Consequences

Merging a version bump now publishes without a further human step. That is
irreversible and accepted: a published npm version cannot be withdrawn, and the
number cannot be reused. The human controls that remain are the three that still
carry meaning: the bump itself arrives as a reviewed pull request, the changelog
section is mandatory, and the job can be removed.

An artifact change caused by non reproducible build output would now fail the
guard. That risk is accepted with evidence rather than assumed away: two builds of
different commits on the same runner produced identical trees locally and in the
case that motivated the guard. A build that stops being reproducible will surface
as a failure, not as a silent publish.

A release that fails the check stops before the tag, so there is no half release.
A tag that already points at the commit releases nothing, and a tag that points
somewhere else fails instead of moving.

The cost is two extra builds on every push to `main`.

## Alternatives considered

Lifting the bot guard in `release.yml` and letting the workflow trigger it. It
breaks the double publish protection for security releases and does not work
anyway, because a `GITHUB_TOKEN` release starts no workflow.

Deriving the version mechanically from the commit instead of reading
`package.json`. It makes the changelog section and the human decision meaningless,
and it cannot express the case the guard is built for: an artifact change that
should not be published at all.

Comparing tracked files instead of building. `dist` is not tracked, so there is
nothing to compare.

Leaving the guard out and relying on review to notice a missing bump. That is the
mechanism that produced the gap.
