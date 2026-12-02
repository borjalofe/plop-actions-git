import { mkdtemp, realpath, rm, stat, writeFile } from "node:fs/promises";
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

/**
 * A checkout path that does not exist yet, under a temporary parent. The parent
 * is canonicalized so the path git reports from `git worktree list --porcelain`
 * is byte-identical to the one the test expects, even where the system temp
 * directory is reached through a symlink.
 */
async function targetPath(prefix: string): Promise<string> {
  const parent = await realpath(await createTempDir(prefix));
  return path.join(parent, "checkout");
}

async function createRepo(prefix = "plop-git-worktree-repo-"): Promise<string> {
  const repoPath = await createTempDir(prefix);
  await runGit(["init", "-b", "main"], { cwd: repoPath });
  await writeFile(path.join(repoPath, "seed.txt"), "seed\n");
  await commitAll(repoPath, "seed");
  return repoPath;
}

async function commitAll(repoPath: string, message: string): Promise<void> {
  await runGit(["add", "-A"], { cwd: repoPath });
  await runGit(["commit", "-m", message], { cwd: repoPath });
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
 * Run with an isolated git configuration and an explicit identity. A machine
 * global config (`commit.gpgsign`, `init.defaultBranch`, a template directory)
 * must not decide whether these tests pass, and the temporary repositories
 * create commits that need an author.
 */
async function withIsolatedGit<T>(body: () => Promise<T>): Promise<T> {
  const configHome = await createTempDir("plop-git-worktree-home-");
  const saved: ReadonlyArray<readonly [string, string | undefined]> = [
    ["GIT_CONFIG_GLOBAL", process.env.GIT_CONFIG_GLOBAL],
    ["GIT_CONFIG_SYSTEM", process.env.GIT_CONFIG_SYSTEM],
    ["HOME", process.env.HOME],
    ...Object.keys(identityEnv).map((key) => [key, process.env[key]] as const),
  ];

  process.env.GIT_CONFIG_GLOBAL = path.join(configHome, "gitconfig");
  process.env.GIT_CONFIG_SYSTEM = path.join(configHome, "gitconfig-system");
  process.env.HOME = configHome;
  Object.assign(process.env, identityEnv);

  try {
    return await body();
  } finally {
    restoreEnv(saved);
  }
}

type WorktreeEntry = {
  path: string;
  head?: string;
  branch?: string;
  detached: boolean;
};

/** Parsed `git worktree list --porcelain`, the source git itself reports from. */
async function worktreeEntries(repoPath: string): Promise<WorktreeEntry[]> {
  const { stdout } = await runGit(["worktree", "list", "--porcelain"], { cwd: repoPath });
  return stdout
    .split("\n\n")
    .map((block) => block.trim())
    .filter((block) => block.length > 0)
    .map((block) => {
      const entry: WorktreeEntry = { path: "", detached: false };
      for (const line of block.split("\n")) {
        if (line.startsWith("worktree ")) {
          entry.path = line.slice("worktree ".length);
        } else if (line.startsWith("HEAD ")) {
          entry.head = line.slice("HEAD ".length);
        } else if (line.startsWith("branch ")) {
          entry.branch = line.slice("branch ".length);
        } else if (line.trim() === "detached") {
          entry.detached = true;
        }
      }
      return entry;
    });
}

async function branches(repoPath: string): Promise<string[]> {
  const { stdout } = await runGit(["branch", "--list", "--format=%(refname:short)"], {
    cwd: repoPath,
  });
  return stdout
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

async function headOf(repoPath: string): Promise<string> {
  const { stdout } = await runGit(["rev-parse", "HEAD"], { cwd: repoPath });
  return stdout.trim();
}

async function invokingBranch(repoPath: string): Promise<string> {
  const { stdout } = await runGit(["rev-parse", "--abbrev-ref", "HEAD"], { cwd: repoPath });
  return stdout.trim();
}

async function porcelain(repoPath: string): Promise<string> {
  const { stdout } = await runGit(["status", "--porcelain"], { cwd: repoPath });
  return stdout.trim();
}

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

describe("worktree action", () => {
  it("creates the branch and its checkout together from HEAD (S1, S11)", async () => {
    await withIsolatedGit(async () => {
      const repoPath = await createRepo();
      const directory = await targetPath("plop-git-worktree-created-");
      const repoHead = await headOf(repoPath);
      const branchesBefore = await branches(repoPath);
      expect(branchesBefore).not.toContain("crud/user/create");

      const run = await action("worktree");
      const message = await run({}, { path: repoPath, directory, branch: "crud/user/create" });

      expect(message).toBe(`Created worktree ${directory} on branch crud/user/create`);
      expect(await branches(repoPath)).toContain("crud/user/create");
      const entries = await worktreeEntries(repoPath);
      expect(entries).toHaveLength(2);
      const created = entries.find((entry) => entry.path === directory);
      expect(created?.branch).toBe("refs/heads/crud/user/create");
      expect(created?.detached).toBe(false);
      expect(created?.head).toBe(repoHead);
      // S1: startPoint defaults to HEAD, so both checkouts hold the same commit.
      expect(await headOf(directory)).toBe(repoHead);
      // S5: nothing is checked out detached.
      expect(entries.filter((entry) => entry.detached)).toHaveLength(0);
      // S13: the invoking working tree did not move.
      expect(await invokingBranch(repoPath)).toBe("main");
      expect(await porcelain(repoPath)).toBe("");
    });
  });

  it("creates the branch from an explicit startPoint instead of HEAD (S1)", async () => {
    await withIsolatedGit(async () => {
      const repoPath = await createRepo();
      await writeFile(path.join(repoPath, "second.txt"), "second\n");
      await commitAll(repoPath, "second");
      await runGit(["branch", "base", "HEAD~1"], { cwd: repoPath });
      const baseHead = await headOf(repoPath);
      const { stdout: baseCommit } = await runGit(["rev-parse", "base"], { cwd: repoPath });
      const directory = await targetPath("plop-git-worktree-startpoint-");

      const run = await action("worktree");
      const message = await run(
        {},
        { path: repoPath, directory, branch: "feature/x", startPoint: "base" },
      );

      expect(message).toBe(`Created worktree ${directory} on branch feature/x`);
      expect(baseCommit.trim()).not.toBe(baseHead);
      expect(await headOf(directory)).toBe(baseCommit.trim());
      const { stdout: branchHead } = await runGit(["rev-parse", "feature/x"], {
        cwd: repoPath,
      });
      expect(branchHead.trim()).toBe(baseCommit.trim());
    });
  });

  it("attaches an existing branch and ignores startPoint when create is false (S1, S11)", async () => {
    await withIsolatedGit(async () => {
      const repoPath = await createRepo();
      await runGit(["branch", "existing"], { cwd: repoPath });
      const repoHead = await headOf(repoPath);
      const branchesBefore = await branches(repoPath);
      const directory = await targetPath("plop-git-worktree-added-");

      const run = await action("worktree");
      const message = await run(
        {},
        {
          path: repoPath,
          directory,
          branch: "existing",
          create: false,
          // Ignored when create is false: a ref that does not exist must not matter.
          startPoint: "refs/heads/does-not-exist",
        },
      );

      expect(message).toBe(`Added worktree ${directory} on branch existing`);
      // S11: the branch already existed and no new branch was created.
      expect(await branches(repoPath)).toEqual(branchesBefore);
      const entries = await worktreeEntries(repoPath);
      expect(entries).toHaveLength(2);
      const added = entries.find((entry) => entry.path === directory);
      expect(added?.branch).toBe("refs/heads/existing");
      expect(added?.detached).toBe(false);
      expect(await headOf(directory)).toBe(repoHead);
      // S13: the invoking working tree did not move.
      expect(await invokingBranch(repoPath)).toBe("main");
      expect(await porcelain(repoPath)).toBe("");
    });
  });

  for (const create of [true, false]) {
    it(`writes nothing on a second run and returns the existing-worktree string (create ${create}) (S2, S12)`, async () => {
      await withIsolatedGit(async () => {
        const repoPath = await createRepo();
        const testBranch = create ? "crud/user/create" : "shared";
        if (!create) {
          await runGit(["branch", "shared"], { cwd: repoPath });
        }
        const directory = await targetPath("plop-git-worktree-idempotent-");

        const run = await action("worktree");
        const first = await run({}, { path: repoPath, directory, branch: testBranch, create });
        expect(first).toBe(
          `${create ? "Created" : "Added"} worktree ${directory} on branch ${testBranch}`,
        );

        const repoHead = await headOf(repoPath);
        const checkoutHead = await headOf(directory);
        const branchesBefore = await branches(repoPath);
        const entriesBefore = await worktreeEntries(repoPath);

        const second = await run({}, { path: repoPath, directory, branch: testBranch, create });

        expect(second).toBe(`Worktree ${directory} already exists on branch ${testBranch}`);
        const entriesAfter = await worktreeEntries(repoPath);
        expect(entriesAfter).toHaveLength(2);
        expect(entriesAfter).toEqual(entriesBefore);
        expect(await branches(repoPath)).toEqual(branchesBefore);
        expect(await headOf(repoPath)).toBe(repoHead);
        expect(await headOf(directory)).toBe(checkoutHead);
      });
    });

    it(`throws instead of resolving when the worktree exists and skipIfExists is false (create ${create}) (S2)`, async () => {
      await withIsolatedGit(async () => {
        const repoPath = await createRepo();
        const testBranch = create ? "crud/user/create" : "shared";
        if (!create) {
          await runGit(["branch", "shared"], { cwd: repoPath });
        }
        const directory = await targetPath("plop-git-worktree-skip-");

        const run = await action("worktree");
        await run({}, { path: repoPath, directory, branch: testBranch, create });

        const attempt = run(
          {},
          { path: repoPath, directory, branch: testBranch, create, skipIfExists: false },
        );
        await expect(attempt).rejects.toThrow(
          `Worktree ${directory} already exists on branch ${testBranch}`,
        );
        expect(await worktreeEntries(repoPath)).toHaveLength(2);
      });
    });
  }

  it("refuses a directory inside the repository root before writing (S3, S14)", async () => {
    await withIsolatedGit(async () => {
      const repoPath = await createRepo();
      const inside = path.join(repoPath, "scratch");
      const run = await action("worktree");

      for (const directory of ["./scratch", inside, repoPath, "."]) {
        const attempt = Promise.resolve().then(() =>
          run({}, { path: repoPath, directory, branch: "crud/user/create" }),
        );
        await expect(attempt).rejects.toThrow("inside the repository root");
        await expect(attempt).rejects.toThrow(repoPath);
        await expect(attempt).rejects.toThrow("crud/user/create");
      }

      // Only the main worktree exists, nothing was written and nothing can be staged.
      const entries = await worktreeEntries(repoPath);
      expect(entries).toHaveLength(1);
      expect(entries[0]?.branch).toBe("refs/heads/main");
      expect(await porcelain(repoPath)).toBe("");
      await expect(stat(inside)).rejects.toThrow();

      await runGit(["add", "-A"], { cwd: repoPath });
      expect(await porcelain(repoPath)).toBe("");
      const { stdout: staged } = await runGit(["diff", "--cached", "--name-only"], {
        cwd: repoPath,
      });
      expect(staged.trim()).toBe("");
    });
  });

  it("refuses a branch already checked out in another worktree naming both paths (S4, S15)", async () => {
    await withIsolatedGit(async () => {
      const repoPath = await createRepo();
      const firstDir = await targetPath("plop-git-worktree-inuse-first-");
      const secondDir = await targetPath("plop-git-worktree-inuse-second-");
      const run = await action("worktree");
      await run({}, { path: repoPath, directory: firstDir, branch: "crud/user/create" });

      const attempt = Promise.resolve().then(() =>
        run({}, { path: repoPath, directory: secondDir, branch: "crud/user/create" }),
      );

      await expect(attempt).rejects.toThrow(firstDir);
      await expect(attempt).rejects.toThrow(secondDir);
      await expect(attempt).rejects.toThrow("crud/user/create");
      // No third directory: plain `git worktree add` refuses, `--force` would not.
      await expect(stat(secondDir)).rejects.toThrow();
      expect(await worktreeEntries(repoPath)).toHaveLength(2);
      expect(await porcelain(repoPath)).toBe("");
    });
  });

  for (const create of [true, false]) {
    it(`leaves the invoking working tree on its branch with an empty status (create ${create}) (S5, S13)`, async () => {
      await withIsolatedGit(async () => {
        const repoPath = await createRepo();
        const testBranch = create ? "crud/user/create" : "existing";
        if (!create) {
          await runGit(["branch", "existing"], { cwd: repoPath });
        }
        const directory = await targetPath("plop-git-worktree-invoking-");
        const branchBefore = await invokingBranch(repoPath);
        const headBefore = await headOf(repoPath);
        const statusBefore = await porcelain(repoPath);
        expect(branchBefore).toBe("main");
        expect(statusBefore).toBe("");

        const run = await action("worktree");
        await run({}, { path: repoPath, directory, branch: testBranch, create });

        expect(await invokingBranch(repoPath)).toBe(branchBefore);
        expect(await headOf(repoPath)).toBe(headBefore);
        expect(await porcelain(repoPath)).toBe("");
      });
    });
  }

  it("throws an actionable config error for invalid config (S6, S7)", async () => {
    await withIsolatedGit(async () => {
      const repoPath = await createRepo();
      const directory = await targetPath("plop-git-worktree-config-");
      const run = await action("worktree");

      await expect(run({}, { path: repoPath, branch: "crud/user/create" })).rejects.toThrow(
        "Invalid worktree config",
      );
      await expect(run({}, { path: repoPath, directory })).rejects.toThrow(
        "Invalid worktree config",
      );
      await expect(run({}, { path: repoPath, directory, branch: "" })).rejects.toThrow(
        "Invalid worktree config",
      );
      await expect(
        run({}, { path: repoPath, directory, branch: "crud/user/create", verbose: "yes" }),
      ).rejects.toThrow("Invalid worktree config");

      expect(await worktreeEntries(repoPath)).toHaveLength(1);
      await expect(stat(directory)).rejects.toThrow();
    });
  });
});
