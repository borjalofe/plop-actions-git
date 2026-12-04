/**
 * Compile-time fixture for the ESM entry point. The default export is the pack
 * function and the named exports are the action factories, schemas and helper
 * functions; both forms are part of the published contract and neither may break
 * while the CommonJS declarations are corrected.
 */
import type { NodePlopAPI } from "node-plop";
import register, { gitCommitAction, gitCommitConfigSchema, initAction } from "plop-actions-git";

declare const plop: NodePlopAPI;

export const registered = register(plop);
export const initialized = initAction({}, { path: ".", initialBranch: "main" });
export const committed = gitCommitAction({}, { message: "Initial commit" });
export const schema = gitCommitConfigSchema;
