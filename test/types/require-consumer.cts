/**
 * Compile-time fixture for the CommonJS entry point. The package rebinds
 * `module.exports` to the pack function, so `require` returns something
 * callable; these lines fail to compile when the shipped declarations describe
 * the module as a plain object again.
 *
 * Nothing here runs. `pnpm types:check` compiles it against `dist/`, and the
 * module name resolves through the package's own `exports` map, so the fixture
 * exercises the declarations a consumer installs rather than the source.
 */
import type { NodePlopAPI } from "node-plop" with { "resolution-mode": "import" };

import register = require("plop-actions-git");

declare const plop: NodePlopAPI;

// S1: `require` returns the pack function, so a plopfile can call it directly.
export const registered = register(plop);

// S2: the forms that already typecheck keep typechecking.
export const registeredThroughDefault = register.default(plop);
export const initialized = register.initAction({}, { path: ".", initialBranch: "main" });
export const committed = register.gitCommitAction({}, { message: "Initial commit" });
export const staged = register.commitStagedChanges(".", "Initial commit", false);
export const schema = register.gitCommitConfigSchema;
