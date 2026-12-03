# 0021. Publish from the workflow with trusted publishing

- Status: Accepted
- Date: 2026-12-03
- Introduced by: the commit carrying this record, `docs(adr): record why publishing stops using a stored token`

## Context

The release workflow authenticated to the registry with a stored secret:

```yaml
- name: Publish to npm
  run: pnpm publish --access public --no-git-checks --provenance
  env:
    NODE_AUTH_TOKEN: ${{ secrets.NPM_TOKEN }}
```

`NPM_TOKEN` was a long-lived npm automation token with publish access to the
package. It outlives the release that used it, any workflow in the repository can
read it, and it has to be rotated by hand; nothing in the repository recorded
when it was last rotated. Provenance was already on, but provenance says which
commit and which workflow a tarball came from, not who was allowed to upload it.

npm now accepts OIDC instead. A job that declares `permissions: id-token: write`
can hand its GitHub identity to the registry, which checks the request against a
publisher configured on the package page and returns a credential valid for one
upload. `0.2.1` is published and verified, which is the state npm requires before
a package can be bound to a trusted publisher.

## Decision

The workflow keeps the OIDC permission it already declared and stops passing a
secret:

- `permissions: id-token: write` stays, because it is what the job trades.
- The `release: published` trigger stays, so only a published GitHub Release
  starts a publish.
- `--provenance` stays. It does not depend on the credential and still records
  the build.
- `--no-git-checks` stays. The publish runs from a checkout of a tagged commit,
  not from a branch, so there is no clean-tree question to ask.
- The `env:` block with `NODE_AUTH_TOKEN` is gone. No registry credential appears
  anywhere in `.github/workflows/release.yml`.

Trusted publishing needs npm 11.5.1 or newer and Node 22 still ships npm 10.9.x,
so the job installs the floor explicitly before it publishes, instead of
inheriting whatever the runner image carries:

```yaml
- name: Install npm with trusted publishing support
  run: npm install --global npm@^11.5.1
```

The other side of the binding is configured once, on the npm package page, as a
GitHub Actions trusted publisher: repository `borjalofe/plop-actions-git`,
workflow filename `release.yml`, no environment. The README lists those fields
under "Releasing to npm (manual)".

## Discarded alternatives

Keeping the token and rotating it on a schedule. The rotation is manual work that
produces nothing visible, and an unrotated token stays valid until someone
remembers it. The failure mode is a leaked credential with publish rights, not a
failed release.

A GitHub Environment holding `NPM_TOKEN` as an environment secret, with a
required reviewer. It narrows who reads the secret and adds an approval before
each publish, but the token still exists, still outlives the job and still has to
be rotated. It also fills the trusted-publisher environment field, which makes
every publish depend on a human being present at release time.

Publishing from a maintainer machine with the token in a local keychain. There is
no workflow to configure and no OIDC binding to get wrong, but it moves the
publish off the runner that already ran `pnpm check` on the tagged commit, and it
reintroduces a long-lived credential in a place this repository cannot audit.

## Consequences

A publish can only start from one of the two configured workflows of
`borjalofe/plop-actions-git`, running for a published release or for a merged
security release pull request. That is the accepted cost: a fork, a renamed
workflow file, a different repository, or a copy of the workflow in a sibling
project is refused by the registry even with the right permissions. Renaming or
moving a workflow file therefore requires updating its trusted publisher on the
package page in the same change, or the next release fails at the publish step.

The token stops being necessary, but deleting the `NPM_TOKEN` repository secret
is a separate maintainer action, taken after one trusted-publishing release
succeeds along each publish path, and it can never be a repository commit.

The repository publishes from two workflows, and each one needs its own trusted
publisher entry: `release.yml` for feature releases and
`security-release-publish.yml` for the security release pipeline. npm accepts up
to ten configurations per package and authorizes an upload when any of them
matches, so the two entries are an additive allowlist, not a precedence order.
Both workflows were migrated in the same change for that reason: a token left in
the second one would have kept the secret alive and made its retirement
impossible, however clean the release workflow looked.

## Evidence

- `test/release-workflow.test.ts` fails before this change on
  `expect(SOURCE).not.toMatch(/NODE_AUTH_TOKEN/)` and on the missing npm install
  step, and passes after it. The same file pins the security release workflow's
  lack of a credential and its npm floor, so the second publisher cannot quietly
  reintroduce a token.
- The same file pins `id-token: write`, `types: [published]`, `--provenance` and
  `--no-git-checks`, so removing any of them fails `pnpm check`.
- npm documents trusted publishing as an additive allowlist of up to ten
  configurations per package, which is what makes two publishing workflows
  viable without a stored credential.
- `0.2.1` is live in the registry, so the trusted publisher can be configured
  before the next release.
