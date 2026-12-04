import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

// A plop action pack is a function that receives the plop instance, and
// `plop.load("plop-actions-git")` calls whatever `require` returns. The bundler
// decides that shape, so these assertions measure the built artifact instead of
// the source: a `tsup` option that turns the CJS export back into a plain object
// must fail here rather than in a consumer's plopfile.
const manifest = JSON.parse(
  readFileSync(fileURLToPath(new URL("../package.json", import.meta.url)), "utf8"),
) as { main?: string; module?: string };

const NAMED_EXPORTS = [
  "initAction",
  "remoteAction",
  "worktreeAction",
  "commitAction",
  "pushAction",
  "gitCommitAction",
  "gitInitConfigSchema",
  "gitRemoteConfigSchema",
  "gitWorktreeConfigSchema",
  "gitCommitConfigSchema",
  "gitPushConfigSchema",
  "pushActiveBranchToUpstream",
  "pushCurrentBranch",
  "commitStagedChanges",
  "stageChangesAndCommit",
];

const cjsPath = fileURLToPath(new URL(`..${manifest.main?.replace(/^\./, "")}`, import.meta.url));
const esmPath = fileURLToPath(new URL(`..${manifest.module?.replace(/^\./, "")}`, import.meta.url));

describe("published entry points", () => {
  it("exposes a callable CommonJS module, so plop.load can call it", () => {
    expect(existsSync(cjsPath)).toBe(true);
    const require = createRequire(import.meta.url);
    const pack = require(cjsPath) as unknown;

    expect(typeof pack).toBe("function");
  });

  it("keeps the named exports reachable from the CommonJS module", () => {
    const require = createRequire(import.meta.url);
    const pack = require(cjsPath) as Record<string, unknown>;

    for (const name of NAMED_EXPORTS) {
      expect(pack[name], name).toBeDefined();
    }
  });

  it("keeps default and module.exports the same function", () => {
    const require = createRequire(import.meta.url);
    const pack = require(cjsPath) as { default?: unknown };

    expect(pack.default).toBe(pack);
  });

  it("exposes a callable default export in ESM", async () => {
    expect(existsSync(esmPath)).toBe(true);
    const pack = (await import(pathToFileURL(esmPath).href)) as { default?: unknown };

    expect(typeof pack.default).toBe("function");
    expect((pack.default as { name?: string }).name).toBe("registerGitCommitPack");
  });
});
