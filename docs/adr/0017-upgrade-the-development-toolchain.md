# 0017. Upgrade the development toolchain and stop at TypeScript 6

- Status: Accepted
- Date: 2026-11-30
- Introduced by: `7104b1c` (upgrade the development toolchain to the current majors)

## Context

The scaffold pinned `@biomejs/biome` 1.9, `tsup` 8, `typescript` 5.8 and `vitest`
3 (`d80708c`, `c95a565`). Dependabot proposed the current majors as one group and
the group could not land: its `check` workflow failed at the lint step, and
`tsup` could not emit declarations under the newest TypeScript.

Two of the four bumps are breaking in ways that a version number does not show.
Biome 2 removed `organizeImports`, moved the recommended rules to
`linter.rules.preset`, replaced `files.ignore` with `files.includes`, and added
markdown and YAML to the formatter, so a configuration written for 1.9 stops
being read at all and a clean repository starts reporting formatting findings in
its documentation. TypeScript 7 ships no compiler API, and `rollup-plugin-dts`,
the plugin behind `tsup`'s `dts: true`, cannot work without it:
`tsup@9` fails with `rollup-plugin-dts requires the TypeScript compiler API`, and
installing the suggested `@typescript/typescript6` shim only moves the failure
to `parseJsonConfigFileContent is not a function`, because `tsup` still reads
that function from the `typescript` resolution.

## Decision

The development dependencies move to `@biomejs/biome ^2.6.9`, `tsup ^9.0.0`,
`typescript ^6.0.3` and `vitest ^5.1.2` (`package.json`, `devDependencies`).

`biome.json` carries the migrated configuration and three decisions of its own:

- `assist.actions.source.organizeImports: "on"`, `linter.rules.preset:
  "recommended"` and `files.includes` are the 2.x spellings of what 1.9 declared,
  written by `biome migrate`. The import order they enforce was applied once with
  `biome check --write` (`src/index.ts`, `src/lib/git-commit.ts`,
  `test/git-actions.test.ts`, `test/git-init.test.ts`).
- An override disables the formatter for `**/*.md`, `**/*.yaml` and `**/*.yml`.
  Biome 2 formats both, Biome 1 did not, and adopting the new grammar would have
  rewritten `README.md`, `docs/adr/README.md` and `pnpm-workspace.yaml` inside a
  dependency pull request. The gate keeps the scope it had: source and JSON.
- `vcs.useIgnoreFile` is enabled, so the check reads `.gitignore` the way the CI
  runner does. Without it, local tooling artifacts such as
  `.atl/.skill-registry.cache.json` became lint failures here and stayed
  invisible on CI, which is the worst of both.

`typescript` stops at 6.x. The declaration build is part of the package contract:
`exports.require.types` and `exports.import.types` point at `dist/index.d.cts` and
`dist/index.d.ts`, so a toolchain that cannot emit them is not an upgrade. 6.0.3
emits both.

Two version targets differ from the Dependabot proposal, both on purpose.
`typescript` is 6.0.3 instead of 7.0.2 for the reason above. `@types/node` stays
on `^22.19.21` instead of `^26.6.11`: these types describe the oldest runtime the
package supports, and typing against a newer one lets a call to an API that Node
20 and 22 do not have pass review and fail for a user.

`engines.node` stays `>=20`, which is the runtime contract of the published
package and matches `tsup`'s `target: "node20"`. The toolchain has a higher
floor (`tsup@9` accepts Node `^22.18.0 || ^24.11.0 || >=26.0.0`, `vitest@5`
accepts `^22.12.0 || ^24.0.0 || >=26.0.0`) and that floor belongs to
contributors, so the README states it instead of the published package raising
it for everyone.

The two findings the new preset raised are fixed rather than suppressed: the
unused `verbose` parameter of `commitRejection` is dropped with its argument, and
the unused `readFile` import leaves the commit test. There is no suppression
comment anywhere in the tree.

## Alternatives considered

- Keep the toolchain as it was. It works today, but the security patches the
  bump carries and the ability to receive future minor updates both depend on
  being on the current major.
- Take the four bumps and drop `dts: true` from `tsup.config.ts`. It would turn
  the declaration build into a separate `tsc` step with its own config, which is
  a larger change than the upgrade and would have to be justified on its own.
- Take TypeScript 7 and pin the plugin to the `@typescript/typescript6` shim.
  Measured: `tsup` still fails on `parseJsonConfigFileContent`, so the pin does
  not work today.
- Keep the markdown and YAML formatting. It reformats 146 lines of documentation
  and the workspace manifest inside a dependency change, which is exactly the
  unrelated churn this repository's review expectations ask a pull request not to
  carry.
- Raise `engines.node` to `^22.18.0`, matching `tsup`. It would tell every user of
  the published package that Node 20 is unsupported, when the built artifact runs
  there.

## Consequences

- `pnpm lint` exits 0 on Biome 2 with no suppressions, and the check now honors
  `.gitignore`, which makes the local run and the CI run agree.
- The runtime bundles do not change: `dist/index.js` and `dist/index.cjs` are
  byte-identical to a build of the same source with `tsup` 8 and TypeScript 5.9.
  The declarations differ only in form: TypeScript 6 splits the single `export`
  statement into a value export and a second `export type` line, with the same
  symbols.
- The package still declares Node 20 and still builds for it; only contributors
  need Node 22.18 or newer, which the README now says.
- `typescript` cannot be bumped past 6.x until `tsup` or `rollup-plugin-dts`
  supports a TypeScript without a compiler API, which is an upstream dependency,
  not a setting here.
- `pnpm-workspace.yaml` keeps its version pins and overrides; only the lockfile
  moved with this upgrade.

## Evidence

- `package.json`, `devDependencies`
- `biome.json`
- `src/lib/git-commit.ts` (`commitRejection` signature), `test/git-commit.test.ts`
- `pnpm lint`, `pnpm test` (68 passing) and `pnpm build` emitting
  `dist/index.d.ts` and `dist/index.d.cts`
- `README.md` section "Development" and "Requirements"
