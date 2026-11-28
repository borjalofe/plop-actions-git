# 0001. Ship the package as dual CJS and ESM

- Status: Accepted
- Date: 2026-06-11
- Introduced by: `d80708c` (scaffold with tsup), confirmed by `54bac87` (verify dist output and exports)
- Revised by: `476a08d` (npm publishConfig with provenance)

## Context

A Plop pack is loaded from a `plopfile`, which runs through the CJS loader, while
projects that consume the pack may themselves be ESM. Plop must stay a single
instance: a bundled copy would break `plop.load` and the generator registry.

## Decision

Build with tsup from one entry point into CJS, ESM and declaration files, with
`splitting: false`, `target: "node20"` and sourcemaps. Declare `node-plop` as a
peer dependency and `zod` as a runtime dependency.

## Alternatives considered

- ESM only: unusable from a classic `plopfile.js`.
- CJS only: excludes ESM consumers and `import` in TypeScript projects.
- Bundling `node-plop`: ships a second Plop instance.

## Consequences

- Three artifacts per build; the declaration build dominates build time.
- `engines.node >= 20` becomes a hard contract for consumers.
- No code splitting keeps each format in one file, so stack traces stay readable.

## Evidence

- `tsup.config.ts:1-11`
- `package.json` (`engines`, `peerDependencies`, `dependencies`, `files`, `publishConfig`)
