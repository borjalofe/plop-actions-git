import { chmod, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { NodePlopAPI } from "node-plop";
import nodePlop from "node-plop";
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

function restoreEnv(saved: ReadonlyArray<readonly [string, string | undefined]>): void {
  for (const [key, value] of saved) {
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
}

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
    restoreEnv(saved);
  }
}

/**
 * Run with no global or system git config and no identity variables, the way a
 * fresh container looks. Both the config file paths and the identity values are
 * isolated, so a developer machine cannot make a test pass on its behalf.
 */
async function withIsolatedConfig<T>(body: () => Promise<T>): Promise<T> {
  const configHome = await createTempDir("plop-git-init-home-");
  const savedConfig = [
    ["GIT_CONFIG_GLOBAL", process.env.GIT_CONFIG_GLOBAL],
    ["GIT_CONFIG_SYSTEM", process.env.GIT_CONFIG_SYSTEM],
    ["HOME", process.env.HOME],
  ] as const;
  const savedIdentity = Object.entries(identityEnv).map(
    ([key]) => [key, process.env[key]] as const,
  );

  process.env.GIT_CONFIG_GLOBAL = path.join(configHome, "gitconfig");
  process.env.GIT_CONFIG_SYSTEM = path.join(configHome, "gitconfig-system");
  process.env.HOME = configHome;
  for (const key of Object.keys(identityEnv)) {
    delete process.env[key];
  }

  try {
    return await body();
  } finally {
    restoreEnv(savedConfig);
    restoreEnv(savedIdentity);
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

  it("throws naming a path that does not exist instead of failing inside git", async () => {
    const parent = await createTempDir("plop-git-init-");
    const missing = path.join(parent, "absent");

    const run = await action("init");

    await expect(run({}, { path: missing })).rejects.toThrow(
      `Repository path does not exist: ${missing}`,
    );
  });

  it("names the failure code when the path exists but cannot be resolved", async () => {
    const parent = await createTempDir("plop-git-init-");
    const first = path.join(parent, "loop-a");
    const second = path.join(parent, "loop-b");
    await symlink(second, first);
    await symlink(first, second);
    const target = path.join(first, "child");

    const run = await action("init");
    const failure = await run({}, { path: target }).catch((error: Error) => error);

    expect(failure).toBeInstanceOf(Error);
    const message = (failure as Error).message;
    expect(message).toContain(target);
    expect(message).toContain("ELOOP");
    expect(message).not.toContain("does not exist");
  });

  // A process with CAP_DAC_OVERRIDE, which root has, reads through the
  // permission bits, so the case cannot be reproduced there and is skipped
  // rather than asserted into a flaky pass.
  const cannotLoseSearchPermission = process.getuid?.() === 0;

  it.skipIf(cannotLoseSearchPermission)(
    "names a permission failure on a parent directory instead of absence",
    async () => {
      const parent = await createTempDir("plop-git-init-");
      const locked = path.join(parent, "locked");
      await mkdir(locked);
      await chmod(locked, 0o000);
      const target = path.join(locked, "child");

      try {
        const run = await action("init");
        const failure = await run({}, { path: target }).catch((error: Error) => error);

        expect(failure).toBeInstanceOf(Error);
        const message = (failure as Error).message;
        expect(message).toContain(target);
        expect(message).toContain("EACCES");
        expect(message).not.toContain("does not exist");
      } finally {
        await chmod(locked, 0o755);
      }
    },
  );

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

    await withIsolatedConfig(async () => {
      const run = await action("init");
      await expect(
        run({}, { path: repoPath, initialBranch: "main", initialMessage: "Initial commit" }),
      ).rejects.toThrow(/identity|Please tell me who you are|user\.email/i);

      expect(await currentBranch(repoPath)).toBe("main");
      const status = await runGit(["status", "--porcelain"], { cwd: repoPath });
      expect(status.stdout).toContain("A  seed.txt");
      await expect(runGit(["rev-list", "--count", "HEAD"], { cwd: repoPath })).rejects.toThrow();
    });
  });

  it("seeds the identity from author so the initial commit works without one", async () => {
    const repoPath = await createTempDir("plop-git-init-");
    await writeFile(path.join(repoPath, "seed.txt"), "seed\n");

    const message = await withIsolatedConfig(async () => {
      const run = await action("init");
      return run(
        {},
        {
          path: repoPath,
          initialBranch: "main",
          initialMessage: "Initial commit",
          author: { name: "Plop Generator", email: "generator@localhost" },
        },
      );
    });

    expect(message).toBe("Initialized repository on main and committed: Initial commit");
    const count = await runGit(["rev-list", "--count", "HEAD"], { cwd: repoPath });
    expect(count.stdout.trim()).toBe("1");
    const name = await runGit(["config", "--local", "user.name"], { cwd: repoPath });
    const email = await runGit(["config", "--local", "user.email"], { cwd: repoPath });
    expect(name.stdout.trim()).toBe("Plop Generator");
    expect(email.stdout.trim()).toBe("generator@localhost");
  });

  it("writes the identity to the repository only, never to global config", async () => {
    const repoPath = await createTempDir("plop-git-init-");

    await withIsolatedConfig(async () => {
      const run = await action("init");
      expect(
        await run(
          {},
          { path: repoPath, author: { name: "Plop Generator", email: "generator@example.com" } },
        ),
      ).toBe("Initialized repository on main");

      const email = await runGit(["config", "--local", "user.email"], { cwd: repoPath });
      expect(email.stdout.trim()).toBe("generator@example.com");
      const name = await runGit(["config", "--local", "user.name"], { cwd: repoPath });
      expect(name.stdout.trim()).toBe("Plop Generator");
      await expect(
        runGit(["config", "--global", "user.email"], { cwd: repoPath }),
      ).rejects.toThrow();
    });
  });

  it("seeds the identity for a commit that a later action creates", async () => {
    const repoPath = await createTempDir("plop-git-init-");
    await writeFile(path.join(repoPath, "seed.txt"), "seed\n");

    const committed = await withIsolatedConfig(async () => {
      const init = await action("init");
      expect(
        await init(
          {},
          { path: repoPath, author: { name: "Plop Generator", email: "generator@localhost" } },
        ),
      ).toBe("Initialized repository on main");

      const commit = await action("commit");
      return commit({}, { path: repoPath, message: "Seeded project", all: true });
    });

    expect(committed).toBe("Committed: Seeded project");
  });

  it("leaves the identity of an existing repository untouched on the skip path", async () => {
    const repoPath = await createTempDir("plop-git-init-");
    await seedRepository(repoPath);

    const run = await action("init");
    const message = await run(
      {},
      { path: repoPath, author: { name: "Plop Generator", email: "generator@localhost" } },
    );

    expect(message).toBe(`Repository already initialized: ${repoPath}`);
    const email = await runGit(["config", "--local", "user.email"], { cwd: repoPath });
    const name = await runGit(["config", "--local", "user.name"], { cwd: repoPath });
    expect(email.stdout.trim()).toBe("test@example.com");
    expect(name.stdout.trim()).toBe("Test User");
  });

  it("rejects a partial author before creating anything", async () => {
    const repoPath = await createTempDir("plop-git-init-");
    const run = await action("init");

    await expect(run({}, { path: repoPath, author: { name: "Plop Generator" } })).rejects.toThrow(
      /Invalid init config:.*author\.email/,
    );
    await expect(
      run({}, { path: repoPath, author: { email: "generator@localhost" } }),
    ).rejects.toThrow(/Invalid init config:.*author\.name/);
    await expect(runGit(["rev-parse", "--git-dir"], { cwd: repoPath })).rejects.toThrow();
  });

  it("rejects an author whose email is not name@host", async () => {
    const repoPath = await createTempDir("plop-git-init-");
    const run = await action("init");

    await expect(
      run({}, { path: repoPath, author: { name: "Plop Generator", email: "not-an-email" } }),
    ).rejects.toThrow(/Invalid init config:.*author\.email/);
    await expect(runGit(["rev-parse", "--git-dir"], { cwd: repoPath })).rejects.toThrow();
  });

  it("throws an actionable config error for an empty initial branch", async () => {
    const repoPath = await createTempDir("plop-git-init-");

    const run = await action("init");

    await expect(run({}, { path: repoPath, initialBranch: "  " })).rejects.toThrow(
      "Invalid init config",
    );
  });
});
