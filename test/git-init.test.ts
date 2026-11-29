import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import nodePlop from "node-plop";
import type { NodePlopAPI } from "node-plop";
import { afterEach, describe, expect, it } from "vitest";
import registerGitCommitPack from "../src/index.js";
import { runGit } from "../src/lib/run-git.js";

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function createTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function seedRepository(dir: string): Promise<void> {
  await runGit(["init", "-b", "main"], { cwd: dir });
  await runGit(["config", "user.email", "test@example.com"], { cwd: dir });
  await runGit(["config", "user.name", "Test User"], { cwd: dir });
}

/**
 * Calling convention of a registered action used by these tests: the registry
 * hands back the action function itself, invoked with answers and config at
 * runtime.
 */
type RegisteredAction = (
  answers: unknown,
  config: Record<string, unknown>,
) => Promise<string> | string;

async function action(name: string): Promise<RegisteredAction> {
  const plop: NodePlopAPI = await nodePlop("");
  registerGitCommitPack(plop);
  const registered = plop.getActionType(name);
  return registered as unknown as RegisteredAction;
}

async function currentBranch(repoPath: string): Promise<string> {
  const { stdout } = await runGit(["symbolic-ref", "--short", "HEAD"], { cwd: repoPath });
  return stdout.trim();
}

const identityEnv = {
  GIT_AUTHOR_NAME: "Test User",
  GIT_AUTHOR_EMAIL: "test@example.com",
  GIT_COMMITTER_NAME: "Test User",
  GIT_COMMITTER_EMAIL: "test@example.com",
} as const;

/**
 * Run with an explicit committer identity. The temporary directory is not a
 * repository yet, so `git config --local` cannot carry it, and reading the
 * machine identity would make these tests pass or fail by environment.
 */
async function withIdentity<T>(body: () => Promise<T>): Promise<T> {
  const saved = Object.entries(identityEnv).map(([key]) => [key, process.env[key]] as const);
  Object.assign(process.env, identityEnv);

  try {
    return await body();
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  }
}

describe("init action", () => {
  it("creates the repository on the requested branch and creates no commit", async () => {
    const repoPath = await createTempDir("plop-git-init-");

    const run = await action("init");
    const message = await run({}, { path: repoPath, initialBranch: "trunk" });

    expect(message).toBe("Initialized repository on trunk");
    expect(await currentBranch(repoPath)).toBe("trunk");
    await expect(runGit(["rev-list", "--count", "HEAD"], { cwd: repoPath })).rejects.toThrow();
  });

  it("defaults the initial branch to main instead of the machine default", async () => {
    const repoPath = await createTempDir("plop-git-init-");

    const run = await action("init");

    expect(await run({}, { path: repoPath })).toBe("Initialized repository on main");
    expect(await currentBranch(repoPath)).toBe("main");
  });

  for (const verbose of [false, true]) {
    it(`commits the initial message verbatim with verbose ${verbose}`, async () => {
      const repoPath = await createTempDir("plop-git-init-");
      await writeFile(path.join(repoPath, "seed.txt"), "seed\n");

      const run = await action("init");
      const message = await withIdentity(() =>
        run(
          {},
          {
            path: repoPath,
            initialBranch: "main",
            initialMessage: "Initial commit",
            verbose,
          },
        ),
      );

      expect(message).toBe("Initialized repository on main and committed: Initial commit");
      const subject = await runGit(["log", "-1", "--pretty=%s"], { cwd: repoPath });
      expect(subject.stdout.trim()).toBe("Initial commit");
      const count = await runGit(["rev-list", "--count", "HEAD"], { cwd: repoPath });
      expect(count.stdout.trim()).toBe("1");
    });
  }

  it("returns the frozen skip string and leaves HEAD, the index and the tree untouched", async () => {
    const repoPath = await createTempDir("plop-git-init-");
    await seedRepository(repoPath);
    await writeFile(path.join(repoPath, "tracked.txt"), "tracked\n");
    await runGit(["add", "-A"], { cwd: repoPath });
    await runGit(["commit", "-m", "initial"], { cwd: repoPath });
    await writeFile(path.join(repoPath, "pending.txt"), "pending\n");
    const headBefore = await runGit(["rev-parse", "HEAD"], { cwd: repoPath });

    const run = await action("init");
    const message = await run({}, { path: repoPath });

    expect(message).toBe(`Repository already initialized: ${repoPath}`);
    const headAfter = await runGit(["rev-parse", "HEAD"], { cwd: repoPath });
    expect(headAfter.stdout).toBe(headBefore.stdout);
    const status = await runGit(["status", "--porcelain"], { cwd: repoPath });
    expect(status.stdout.trim()).toBe("?? pending.txt");
  });

  it("throws naming the path when skipIfExists is false and the repository exists", async () => {
    const repoPath = await createTempDir("plop-git-init-");
    await seedRepository(repoPath);

    const run = await action("init");

    await expect(run({}, { path: repoPath, skipIfExists: false })).rejects.toThrow(
      `Repository already initialized: ${repoPath}`,
    );
  });

  it("composes with the commit action when no initial message is requested", async () => {
    const repoPath = await createTempDir("plop-git-init-");
    await writeFile(path.join(repoPath, "seed.txt"), "seed\n");

    const init = await action("init");
    expect(await init({}, { path: repoPath })).toBe("Initialized repository on main");

    await runGit(["config", "user.email", "test@example.com"], { cwd: repoPath });
    await runGit(["config", "user.name", "Test User"], { cwd: repoPath });
    const commit = await action("commit");
    expect(await commit({}, { path: repoPath, message: "Seeded project", all: true })).toBe(
      "Committed: Seeded project",
    );
  });

  it("rejects instead of hanging when git is missing from PATH", async () => {
    const repoPath = await createTempDir("plop-git-init-");
    const emptyBin = await createTempDir("plop-git-init-bin-");
    const originalPath = process.env.PATH;
    process.env.PATH = emptyBin;

    try {
      const run = await action("init");
      await expect(run({}, { path: repoPath })).rejects.toThrow(/ENOENT|spawn git/i);
    } finally {
      process.env.PATH = originalPath;
    }
  });

  it("throws git's own diagnostics when the initial commit has no identity, leaving files staged", async () => {
    const repoPath = await createTempDir("plop-git-init-");
    await writeFile(path.join(repoPath, "seed.txt"), "seed\n");
    const configHome = await createTempDir("plop-git-init-home-");
    const original = {
      global: process.env.GIT_CONFIG_GLOBAL,
      system: process.env.GIT_CONFIG_SYSTEM,
      home: process.env.HOME,
    };
    process.env.GIT_CONFIG_GLOBAL = path.join(configHome, "gitconfig");
    process.env.GIT_CONFIG_SYSTEM = path.join(configHome, "gitconfig-system");
    process.env.HOME = configHome;
    const inheritedIdentity = Object.keys(identityEnv).map(
      (key) => [key, process.env[key]] as const,
    );
    for (const key of Object.keys(identityEnv)) {
      delete process.env[key];
    }

    try {
      const run = await action("init");
      await expect(
        run({}, { path: repoPath, initialBranch: "main", initialMessage: "Initial commit" }),
      ).rejects.toThrow(/identity|Please tell me who you are|user\.email/i);

      expect(await currentBranch(repoPath)).toBe("main");
      const status = await runGit(["status", "--porcelain"], { cwd: repoPath });
      expect(status.stdout).toContain("A  seed.txt");
      await expect(runGit(["rev-list", "--count", "HEAD"], { cwd: repoPath })).rejects.toThrow();
    } finally {
      process.env.GIT_CONFIG_GLOBAL = original.global;
      process.env.GIT_CONFIG_SYSTEM = original.system;
      process.env.HOME = original.home;
      for (const [key, value] of inheritedIdentity) {
        if (value === undefined) {
          delete process.env[key];
        } else {
          process.env[key] = value;
        }
      }
    }
  });

  it("throws an actionable config error for an empty initial branch", async () => {
    const repoPath = await createTempDir("plop-git-init-");

    const run = await action("init");

    await expect(run({}, { path: repoPath, initialBranch: "  " })).rejects.toThrow(
      "Invalid init config",
    );
  });
});
