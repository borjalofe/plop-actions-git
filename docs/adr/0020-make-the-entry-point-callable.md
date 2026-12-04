# 0020. Make the entry point callable

- Status: Accepted
- Date: 2026-12-03
- Introduced by: `ea4bc62` (make the published export loadable as a plop action pack)

## Context

`0.2.0` shipped, and the usage example its own README teaches did not work.
`plop.load("plop-actions-git")` inside a plopfile failed with `plop is not a
function`, registered none of the seven action types, and left the run with the
built-in actions only. The same install works when the pack is registered
directly, so the defect sat between the actions and the module boundary.

ADR 0001 decided that the package ships both outputs. It did not decide what the
CommonJS one returns. Measured on the published artifact, in a clean consumer
install with `node-plop` 0.32.3 as the peer:

```
CJS  typeof module.exports: object
CJS  typeof .default     : function      (registerGitCommitPack)
ESM  typeof default      : function
```

`require("plop-actions-git")` was the module namespace, not the pack. A plop
action pack is a function that receives the plop instance, and `plop.load` calls
whatever module resolution returns, so the object was handed to a call site that
needs a callee.

## Decision

The CommonJS bundle is finished by rebinding `module.exports` to the default
export, carrying the named ones with it (`tsup.config.ts:16-22`):

```
module.exports = Object.assign(module.exports.default, module.exports);
```

The line is emitted only for the CJS format, through `esbuildOptions` and its
`footer`, because the same string in the ESM bundle would reference `module` and
throw. The ESM output stays exactly as before.

Both entry points are therefore the same function: `require(...)(plop)` and
`require(...).default(plop)` are the same call, and `initAction`, the other
action factories and the five schemas stay reachable as properties of it.

`test/pack-export.test.ts` pins the shape by measuring `dist/index.cjs` and
`dist/index.js` instead of the source, because the source was never wrong: the
shape comes from the bundler. A `tsup` upgrade or an option change that turns the
CJS export back into a namespace fails `pnpm check`.

## Discarded alternatives

A hand-written wrapper file that `require`s `dist/index.cjs` and reassigns
`module.exports`. It is the same line, moved into a second artifact that has to
be shipped, added to `files`, kept in step with the entry fields, and cannot be
checked by the test that reads the bundle. The footer keeps the mechanism in one
place, next to the configuration that produces it.

`cjsInterop: true`, the option that looks like the answer. Measured after
enabling it and rebuilding: `typeof module.exports` was still `object`, with the
same keys. The option applies to a module whose default export is the only one;
this module also has named exports.

Documentation only, teaching `register(plop)` and leaving `plop.load` out. It
would keep working, but it would also contradict the plop convention a consumer
already knows, and would have shipped a README whose first snippet is the one
that fails. The pack is a function by contract; the entry point should be too.

Moving the named exports behind a namespace object so the function can be the
only export. Every consumer importing `initAction` or a schema would break, for a
shape that nothing in the contract asks for.

## Consequences

This record accepted a typing gap: the published `d.cts` described an ES module
with a default export, so a TypeScript consumer writing
`require("plop-actions-git")(plop)` got a type error where the runtime works, and
typing that shape needed `export =`, which would drop the named types the same
file declared. [0024](0024-type-the-callable-commonjs-entry-point.md) removed it by
generating that declaration after the build, so the CommonJS call form compiles
today. Every supported pattern stays typed: `plop.load` takes a name, the ESM
default import is the same function, and the named properties hang off the
callable CommonJS value.

`init` also stopped leaking `spawn git ENOENT` for a path that does not exist
(`src/lib/git-init.ts:36-43`). Git is spawned with the target as its working
directory, so a missing directory surfaced as a missing executable; the action
now names the path before starting git.

## Evidence

- `test/pack-export.test.ts:34-38` fails with `expected 'object' to be
  'function'` before the footer and passes after it.
- `test/git-init.test.ts:191-199` asserts the error names the missing path.
- Measured on the built bundle after the change: `typeof module.exports` is
  `function`, its `name` is `registerGitCommitPack`, `initAction` is a function,
  and `module.exports.default === module.exports`.
- A generator run through `plop.load` against the built bundle produced
  `Initialized repository on trunk`, `Committed: docs: add hello` and no
  failures, with the plopfile awaiting the load
  (`test/consumer-load.test.ts`).
- Measured without the `await`: the action type list is `[]` right after
  `nodePlop` returns, and the run fails with `Invalid action (#1)`; registration
  lands about 110 ms later.
