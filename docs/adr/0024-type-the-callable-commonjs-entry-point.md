# 0024. Type the callable CommonJS entry point

- Status: Accepted
- Date: 2026-12-04
- Introduced by: `c77b0e4` (type the callable CommonJS entry point)
- Amends: [0020](0020-make-the-entry-point-callable.md)

## Context

ADR 0020 made the CommonJS entry point callable at runtime and accepted one gap
in its Consequences: the published `d.cts` still described an ES module with a
default export, so a TypeScript consumer writing `require("plop-actions-git")(plop)`
got a type error where the runtime worked.

That gap was walked into, not theorised. Measured on the published `0.2.1` in a
CommonJS TypeScript project, against the shipped declarations:

```
test/types/require-consumer.cts(17,27): error TS2349: This expression is not callable.
  Type 'typeof import(".../dist/index")' has no call signatures.
```

The same file compiles after replacing the call with `register.default(plop)`, and
the same call runs correctly under Node, so the defect is in the declaration and
nowhere else.

`tsup` generates both declaration files from the ES module source, and
`rollup-plugin-dts` emits an ES module shape: named exports plus
`registerGitCommitPack as default`. A footer cannot correct it, because a module
that already has exported elements cannot also carry an export assignment
(`TS2309`). Appending `export = ...` to the generated file produces a second,
worse error rather than a fix.

## Decision

The build finishes the CommonJS declaration the way it already finishes the
CommonJS bundle. `scripts/write-cjs-types.mjs` runs after `tsup` and replaces
`dist/index.d.cts` with an export assignment of the call signature intersected
with every export of the ESM module:

```ts
import type { NodePlopAPI } from 'node-plop';

declare const registerGitCommitPack: ((plop: NodePlopAPI) => void) &
  typeof import('./index.js', { with: { 'resolution-mode': 'import' } });

export = registerGitCommitPack;
```

Three properties matter:

- The call signature is first, so `require(...)(plop)` compiles.
- The intersection keeps `default`, `initAction`, the other action factories, the
  five schemas and the helper functions typed on the same value, so nothing that
  already typechecked loses its type.
- `dist/index.d.ts` is left exactly as generated: it is the ESM shape, and the ESM
  shape is accurate.

The override is a generated artifact, not a second hand-written declaration: it is
twelve lines that reference the generated file instead of copying it, so widening
an action config does not have to be repeated in two places. `files` already ships
`dist`, so the corrected declaration reaches consumers, and `scripts/` stays out of
the package.

`test/types/` holds the guard: two fixtures, one CommonJS and one ESM, compile
against `dist/` through the package's own `exports` map under `module: node16`.
`pnpm types:check` runs them, and `pnpm check` runs `pnpm types:check` after
`pnpm build`, so the declaration cannot drift from the bundle without failing the
check.

Measured after the change: `dist/index.cjs` and `dist/index.js` are byte identical
to the build of the previous commit (`sha256` `b28689bf...` and `fd74b6c2...`),
because only the declaration is replaced.

## Discarded alternatives

A `footer` in the `dts` section of `tsup.config.ts`. It reads like the symmetric
counterpart of the `js` footer that ADR 0020 chose, and it cannot work: the
generated file already exports, so an export assignment appended to it is invalid
TypeScript rather than an addition.

A complete hand-written `dist/index.d.cts`, committed and copied by the build. It
would be accurate today and would drift on the first change to an action config,
with nothing to catch the drift except the same fixture that already catches this.

Writing the source with `export =` in a dedicated CommonJS entry. TypeScript
rejects an export assignment in a file the compiler sees as an ES module, and
`tsup` derives both formats from one source, so the source would have to fork to
describe it.

Moving the named exports behind a namespace object so the function is the only
export. Rejected in 0020 for the runtime, and rejected here for the types for the
same reason: every consumer importing `initAction` breaks.

Telling consumers to cast, or to use `require(...).default`. It is the option we
walked into for `0.2.1`, and it makes the README teach a form the runtime does not
require. The published types describe the published bundle instead.

## Consequences

The CommonJS declaration is produced in two steps: `tsup` writes it, then the
script replaces it. A `tsup` option that changes the generated ESM shape, such as
dropping the ESM declaration or renaming it, breaks the script, so the script reads
the file first and fails loudly when it is missing instead of writing a declaration
that points at nothing.

`export =` means a CommonJS consumer can no longer name the module namespace type.
That shape never matched the runtime, where `module.exports` is the function, so
nothing that worked before is lost.

`TypeScript` resolves the fixture through the package `exports` map, which requires
a build before the check. `pnpm check` builds before it typechecks for that reason,
and running `pnpm types:check` on a clean checkout without `pnpm build` fails on a
missing `dist/index.d.ts` rather than passing on stale output.

## Evidence

- `test/types/require-consumer.cts:17` fails with `TS2349` and `has no call
  signatures` on the declarations built from the previous commit, and it is the
  only error in both fixtures.
- The same two fixtures exit `0` after the declaration is replaced.
- `sha256sum` before and after the change reports the same digest for
  `dist/index.cjs` and `dist/index.js`, and `pnpm types:check` fails when
  `scripts/write-cjs-types.mjs` is not part of the build.
- The declaration is twelve lines that import the generated file, so
  `dist/index.d.cts` has no copy of the action config types to fall behind.
