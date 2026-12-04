import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { commitAction } from "../src/commit-action.js";
import { gitCommitAction } from "../src/git-commit-action.js";
import { commitStagedChanges } from "../src/lib/git-commit.js";
import { stageChangesAndCommit } from "../src/lib/git-stage.js";
import { runGit } from "../src/lib/run-git.js";
import { gitCommitConfigSchema } from "../src/schemas/git-commit-config.js";

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function createTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function initGitRepo(dir: string, branch = "main"): Promise<void> {
  await runGit(["init", "-b", branch], { cwd: dir });
  await runGit(["config", "user.email", "test@example.com"], { cwd: dir });
  await runGit(["config", "user.name", "Test User"], { cwd: dir });
}

async function createBareRemote(): Promise<string> {
  const bareDir = await createTempDir("plop-git-commit-bare-");
  await runGit(["init", "--bare", "-b", "main"], { cwd: bareDir });
  return bareDir;
}

describe("gitCommitConfigSchema", () => {
  it("rejects when neither files nor all is provided", () => {
    const result = gitCommitConfigSchema.safeParse({
      path: "/tmp/repo",
      message: "test",
    });
    expect(result.success).toBe(false);
  });

  it("rejects when files and all are provided together", () => {
    const result = gitCommitConfigSchema.safeParse({
      path: "/tmp/repo",
      message: "test",
      files: "a.txt",
      all: true,
    });
    expect(result.success).toBe(false);
  });

  it("rejects empty message", () => {
    const result = gitCommitConfigSchema.safeParse({
      path: "/tmp/repo",
      message: "   ",
      all: true,
    });
    expect(result.success).toBe(false);
  });
});

describe("gitCommitAction", () => {
  it("commits a single file when files is provided", async () => {
    const repoPath = await createTempDir("plop-git-commit-repo-");
    await initGitRepo(repoPath);
    await writeFile(path.join(repoPath, "tracked.txt"), "tracked\n");
    await writeFile(path.join(repoPath, "other.txt"), "other\n");
    await runGit(["add", "tracked.txt", "other.txt"], { cwd: repoPath });
    await runGit(["commit", "-m", "initial"], { cwd: repoPath });

    await writeFile(path.join(repoPath, "tracked.txt"), "updated\n");
    await writeFile(path.join(repoPath, "other.txt"), "new other\n");

    const message = await gitCommitAction(
      {},
      {
        path: repoPath,
        message: "update tracked only",
        files: "tracked.txt",
      },
    );

    expect(message).toContain("Committed");
    const log = await runGit(["show", "--name-only", "--pretty=format:"], { cwd: repoPath });
    expect(log.stdout.trim().split("\n")).toEqual(["tracked.txt"]);
  });

  it("confines a files-scoped commit and leaves unrelated staged paths staged", async () => {
    const repoPath = await createTempDir("plop-git-commit-repo-");
    await initGitRepo(repoPath);
    await writeFile(path.join(repoPath, "tracked.txt"), "tracked\n");
    await writeFile(path.join(repoPath, "bystander.txt"), "bystander\n");
    await runGit(["add", "tracked.txt", "bystander.txt"], { cwd: repoPath });
    await runGit(["commit", "-m", "initial"], { cwd: repoPath });

    await writeFile(path.join(repoPath, "tracked.txt"), "updated\n");
    await writeFile(path.join(repoPath, "bystander.txt"), "staged bystander\n");
    await runGit(["add", "bystander.txt"], { cwd: repoPath });

    const message = await gitCommitAction(
      {},
      {
        path: repoPath,
        message: "only tracked",
        files: "tracked.txt",
        allowUnrelatedStaged: true,
      },
    );

    expect(message).toContain("Committed");
    const committed = await runGit(["show", "--name-only", "--pretty=format:"], { cwd: repoPath });
    expect(committed.stdout.trim().split("\n")).toEqual(["tracked.txt"]);
    const stillStaged = await runGit(["diff", "--cached", "--name-only"], { cwd: repoPath });
    expect(stillStaged.stdout.trim()).toBe("bystander.txt");
  });

  it("refuses to commit while the index holds staged paths outside files", async () => {
    const repoPath = await createTempDir("plop-git-commit-repo-");
    await initGitRepo(repoPath);
    await writeFile(path.join(repoPath, "tracked.txt"), "tracked\n");
    await writeFile(path.join(repoPath, "bystander.txt"), "bystander\n");
    await runGit(["add", "tracked.txt", "bystander.txt"], { cwd: repoPath });
    await runGit(["commit", "-m", "initial"], { cwd: repoPath });

    await writeFile(path.join(repoPath, "tracked.txt"), "updated\n");
    await writeFile(path.join(repoPath, "bystander.txt"), "staged bystander\n");
    await runGit(["add", "bystander.txt"], { cwd: repoPath });

    await expect(
      gitCommitAction(
        {},
        {
          path: repoPath,
          message: "only tracked",
          files: "tracked.txt",
        },
      ),
    ).rejects.toThrow(/bystander\.txt/);

    const staged = await runGit(["diff", "--cached", "--name-only"], { cwd: repoPath });
    expect(staged.stdout.trim().split("\n").sort()).toEqual(["bystander.txt", "tracked.txt"]);
    const log = await runGit(["log", "--oneline"], { cwd: repoPath });
    expect(log.stdout.trim().split("\n")).toHaveLength(1);
  });

  it("commits the working tree content of a listed file, not only its staged hunk", async () => {
    const repoPath = await createTempDir("plop-git-commit-repo-");
    await initGitRepo(repoPath);
    await writeFile(path.join(repoPath, "tracked.txt"), "first\nsecond\n");
    await runGit(["add", "tracked.txt"], { cwd: repoPath });
    await runGit(["commit", "-m", "initial"], { cwd: repoPath });

    await writeFile(path.join(repoPath, "tracked.txt"), "first staged\nsecond\n");
    await runGit(["add", "tracked.txt"], { cwd: repoPath });
    await writeFile(path.join(repoPath, "tracked.txt"), "first staged\nsecond later\n");

    await gitCommitAction(
      {},
      {
        path: repoPath,
        message: "whole file",
        files: "tracked.txt",
      },
    );

    const content = await runGit(["show", "HEAD:tracked.txt"], { cwd: repoPath });
    expect(content.stdout).toBe("first staged\nsecond later\n");
  });

  it("commits the whole index when all is true, confinement not applying", async () => {
    const repoPath = await createTempDir("plop-git-commit-repo-");
    await initGitRepo(repoPath);
    await writeFile(path.join(repoPath, "tracked.txt"), "tracked\n");
    await writeFile(path.join(repoPath, "bystander.txt"), "bystander\n");
    await runGit(["add", "tracked.txt", "bystander.txt"], { cwd: repoPath });
    await runGit(["commit", "-m", "initial"], { cwd: repoPath });

    await writeFile(path.join(repoPath, "tracked.txt"), "updated\n");
    await writeFile(path.join(repoPath, "bystander.txt"), "also updated\n");
    await runGit(["add", "bystander.txt"], { cwd: repoPath });

    await gitCommitAction(
      {},
      {
        path: repoPath,
        message: "everything",
        all: true,
      },
    );

    const committed = await runGit(["show", "--name-only", "--pretty=format:"], { cwd: repoPath });
    expect(committed.stdout.trim().split("\n").sort()).toEqual(["bystander.txt", "tracked.txt"]);
  });

  it("stages and commits all pending changes when all is true", async () => {
    const repoPath = await createTempDir("plop-git-commit-repo-");
    await initGitRepo(repoPath);
    await writeFile(path.join(repoPath, "tracked.txt"), "tracked\n");
    await runGit(["add", "tracked.txt"], { cwd: repoPath });
    await runGit(["commit", "-m", "initial"], { cwd: repoPath });

    await writeFile(path.join(repoPath, "tracked.txt"), "updated\n");
    await writeFile(path.join(repoPath, "new.txt"), "new\n");

    await gitCommitAction(
      {},
      {
        path: repoPath,
        message: "commit everything",
        all: true,
      },
    );

    const status = await runGit(["status", "--porcelain"], { cwd: repoPath });
    expect(status.stdout.trim()).toBe("");
  });

  it("resolves without error when skipEmpty is true and there is nothing to commit", async () => {
    const repoPath = await createTempDir("plop-git-commit-repo-");
    await initGitRepo(repoPath);
    await writeFile(path.join(repoPath, "file.txt"), "content\n");
    await runGit(["add", "file.txt"], { cwd: repoPath });
    await runGit(["commit", "-m", "initial"], { cwd: repoPath });

    const message = await gitCommitAction(
      {},
      {
        path: repoPath,
        message: "noop",
        all: true,
        skipEmpty: true,
      },
    );

    expect(message).toBe("Nothing to commit");
  });

  it("throws when skipEmpty is false and there is nothing to commit", async () => {
    const repoPath = await createTempDir("plop-git-commit-repo-");
    await initGitRepo(repoPath);

    await expect(
      gitCommitAction(
        {},
        {
          path: repoPath,
          message: "noop",
          all: true,
          skipEmpty: false,
        },
      ),
    ).rejects.toThrow("Nothing to commit");
  });

  it("throws when path is not a git repository", async () => {
    const repoPath = await createTempDir("plop-git-commit-repo-");

    await expect(
      gitCommitAction(
        {},
        {
          path: repoPath,
          message: "test",
          all: true,
        },
      ),
    ).rejects.toThrow("Not a git repository");
  });

  it("throws on invalid config", async () => {
    await expect(
      gitCommitAction(
        {},
        {
          path: process.cwd(),
          message: "test",
        },
      ),
    ).rejects.toThrow("Invalid gitCommit config");
  });

  async function setUpstream(
    repoPath: string,
    branch: string,
    remote: string,
    mergeRef: string,
  ): Promise<void> {
    await runGit(["config", `branch.${branch}.remote`, remote], { cwd: repoPath });
    await runGit(["config", `branch.${branch}.merge`, mergeRef], { cwd: repoPath });
  }

  it("publishes the active branch to its configured upstream, honoring a non-origin remote and a different remote branch name", async () => {
    const bareDir = await createBareRemote();
    const repoPath = await createTempDir("plop-git-commit-repo-");
    await initGitRepo(repoPath, "work");
    await runGit(["remote", "add", "upstream", bareDir], { cwd: repoPath });
    await setUpstream(repoPath, "work", "upstream", "refs/heads/published");

    await writeFile(path.join(repoPath, "file.txt"), "content\n");

    const message = await gitCommitAction(
      {},
      {
        path: repoPath,
        message: "first commit",
        files: "file.txt",
      },
    );

    expect(message).toContain("Committed and pushed to upstream/published");

    const published = await runGit(["log", "-1", "--pretty=format:%s", "published"], {
      cwd: bareDir,
    });
    expect(published.stdout.trim()).toBe("first commit");

    await expect(
      runGit(["rev-parse", "--verify", "refs/heads/work"], { cwd: bareDir }),
    ).rejects.toThrow();
  });

  it("does not fall back to origin when the active branch has no configured upstream", async () => {
    const bareDir = await createBareRemote();
    const repoPath = await createTempDir("plop-git-commit-repo-");
    await initGitRepo(repoPath);
    await runGit(["remote", "add", "origin", bareDir], { cwd: repoPath });

    await writeFile(path.join(repoPath, "file.txt"), "content\n");

    const message = await gitCommitAction(
      {},
      {
        path: repoPath,
        message: "local only",
        files: "file.txt",
      },
    );

    expect(message).toContain("push skipped: no upstream configured");
    await expect(
      runGit(["rev-parse", "--verify", "refs/heads/main"], { cwd: bareDir }),
    ).rejects.toThrow();
  });

  it("skips the push on a detached HEAD without inventing a destination", async () => {
    const repoPath = await createTempDir("plop-git-commit-repo-");
    await initGitRepo(repoPath);
    await writeFile(path.join(repoPath, "first.txt"), "one\n");
    await runGit(["add", "-A"], { cwd: repoPath });
    await runGit(["commit", "-m", "base"], { cwd: repoPath });
    const head = await runGit(["rev-parse", "HEAD"], { cwd: repoPath });
    await runGit(["checkout", head.stdout.trim()], { cwd: repoPath });

    await writeFile(path.join(repoPath, "second.txt"), "two\n");

    const message = await gitCommitAction(
      {},
      {
        path: repoPath,
        message: "detached commit",
        files: "second.txt",
      },
    );

    expect(message).toContain("push skipped: HEAD is detached");
    const log = await runGit(["log", "-1", "--pretty=format:%s"], { cwd: repoPath });
    expect(log.stdout.trim()).toBe("detached commit");
  });

  it("skips the push when the configured remote does not exist", async () => {
    const repoPath = await createTempDir("plop-git-commit-repo-");
    await initGitRepo(repoPath);
    await setUpstream(repoPath, "main", "ghost", "refs/heads/main");
    await writeFile(path.join(repoPath, "file.txt"), "content\n");

    const message = await gitCommitAction(
      {},
      {
        path: repoPath,
        message: "missing remote",
        files: "file.txt",
      },
    );

    expect(message).toContain("configured remote ghost");
    expect(message).toContain("does not exist");
    const log = await runGit(["log", "-1", "--pretty=format:%s"], { cwd: repoPath });
    expect(log.stdout.trim()).toBe("missing remote");
  });

  it("warns but does not throw when the push to the configured upstream fails", async () => {
    const repoPath = await createTempDir("plop-git-commit-repo-");
    await initGitRepo(repoPath);
    await runGit(["remote", "add", "backup", "/definitely/not/a/git/remote"], { cwd: repoPath });
    await setUpstream(repoPath, "main", "backup", "refs/heads/main");
    await writeFile(path.join(repoPath, "file.txt"), "content\n");

    const message = await gitCommitAction(
      {},
      {
        path: repoPath,
        message: "commit without push",
        files: "file.txt",
      },
    );

    expect(message).toContain("Committed; push failed");
    const log = await runGit(["log", "-1", "--pretty=format:%s"], { cwd: repoPath });
    expect(log.stdout.trim()).toBe("commit without push");
  });

  it("refuses naming every staged path outside files", async () => {
    const repoPath = await createTempDir("plop-git-commit-repo-");
    await initGitRepo(repoPath);
    await writeFile(path.join(repoPath, "tracked.txt"), "tracked\n");
    await writeFile(path.join(repoPath, "b.txt"), "b\n");
    await writeFile(path.join(repoPath, "d.txt"), "d\n");
    await runGit(["add", "-A"], { cwd: repoPath });
    await runGit(["commit", "-m", "initial"], { cwd: repoPath });

    await writeFile(path.join(repoPath, "tracked.txt"), "updated\n");
    await writeFile(path.join(repoPath, "b.txt"), "staged b\n");
    await writeFile(path.join(repoPath, "d.txt"), "staged d\n");
    await runGit(["add", "b.txt", "d.txt"], { cwd: repoPath });

    await expect(
      gitCommitAction(
        {},
        {
          path: repoPath,
          message: "only tracked",
          files: "tracked.txt",
        },
      ),
    ).rejects.toThrow(/b\.txt[\s\S]*d\.txt/);

    const log = await runGit(["log", "--oneline"], { cwd: repoPath });
    expect(log.stdout.trim().split("\n")).toHaveLength(1);
  });

  it("resolves as nothing to commit when only paths outside files are staged", async () => {
    const repoPath = await createTempDir("plop-git-commit-repo-");
    await initGitRepo(repoPath);
    await writeFile(path.join(repoPath, "tracked.txt"), "tracked\n");
    await writeFile(path.join(repoPath, "bystander.txt"), "bystander\n");
    await runGit(["add", "-A"], { cwd: repoPath });
    await runGit(["commit", "-m", "initial"], { cwd: repoPath });

    await writeFile(path.join(repoPath, "bystander.txt"), "staged bystander\n");
    await runGit(["add", "bystander.txt"], { cwd: repoPath });

    const message = await gitCommitAction(
      {},
      {
        path: repoPath,
        message: "noop",
        files: "tracked.txt",
      },
    );

    expect(message).toBe("Nothing to commit");
    const staged = await runGit(["diff", "--cached", "--name-only"], { cwd: repoPath });
    expect(staged.stdout.trim()).toBe("bystander.txt");
  });

  it("confines the commit through the commit action too", async () => {
    const repoPath = await createTempDir("plop-git-commit-repo-");
    await initGitRepo(repoPath);
    await writeFile(path.join(repoPath, "tracked.txt"), "tracked\n");
    await writeFile(path.join(repoPath, "bystander.txt"), "bystander\n");
    await runGit(["add", "-A"], { cwd: repoPath });
    await runGit(["commit", "-m", "initial"], { cwd: repoPath });

    await writeFile(path.join(repoPath, "tracked.txt"), "updated\n");
    await writeFile(path.join(repoPath, "bystander.txt"), "staged bystander\n");
    await runGit(["add", "bystander.txt"], { cwd: repoPath });

    await expect(
      commitAction(
        {},
        {
          path: repoPath,
          message: "only tracked",
          files: "tracked.txt",
        },
      ),
    ).rejects.toThrow(/bystander\.txt/);

    await commitAction(
      {},
      {
        path: repoPath,
        message: "only tracked",
        files: "tracked.txt",
        allowUnrelatedStaged: true,
      },
    );

    const committed = await runGit(["show", "--name-only", "--pretty=format:"], { cwd: repoPath });
    expect(committed.stdout.trim()).toBe("tracked.txt");
    const staged = await runGit(["diff", "--cached", "--name-only"], { cwd: repoPath });
    expect(staged.stdout.trim()).toBe("bystander.txt");
  });

  it("completes a merge in progress even though files is scoped", async () => {
    const repoPath = await createTempDir("plop-git-commit-repo-");
    await initGitRepo(repoPath);
    await writeFile(path.join(repoPath, "file.txt"), "base\n");
    await runGit(["add", "file.txt"], { cwd: repoPath });
    await runGit(["commit", "-m", "base"], { cwd: repoPath });

    await runGit(["checkout", "-q", "-b", "side"], { cwd: repoPath });
    await writeFile(path.join(repoPath, "file.txt"), "side\n");
    await runGit(["add", "file.txt"], { cwd: repoPath });
    await runGit(["commit", "-m", "side"], { cwd: repoPath });

    await runGit(["checkout", "-q", "main"], { cwd: repoPath });
    await writeFile(path.join(repoPath, "file.txt"), "main\n");
    await runGit(["add", "file.txt"], { cwd: repoPath });
    await runGit(["commit", "-m", "main"], { cwd: repoPath });

    await expect(runGit(["merge", "side"], { cwd: repoPath })).rejects.toThrow();
    await writeFile(path.join(repoPath, "file.txt"), "main and side\n");
    await runGit(["add", "file.txt"], { cwd: repoPath });

    await gitCommitAction(
      {},
      {
        path: repoPath,
        message: "merge side",
        files: "file.txt",
      },
    );

    const log = await runGit(["log", "-1", "--pretty=format:%s"], { cwd: repoPath });
    expect(log.stdout.trim()).toBe("merge side");
    const parents = await runGit(["rev-list", "--parents", "-n", "1", "HEAD"], { cwd: repoPath });
    expect(parents.stdout.trim().split(" ")).toHaveLength(3);
    await expect(
      runGit(["rev-parse", "-q", "--verify", "MERGE_HEAD"], { cwd: repoPath }),
    ).rejects.toThrow();
  });

  describe("structured commit result", () => {
    it("names the commit it created and the paths it contains", async () => {
      const repoPath = await createTempDir("plop-git-commit-result-");
      await initGitRepo(repoPath);
      await writeFile(path.join(repoPath, "a.txt"), "a\n");
      await writeFile(path.join(repoPath, "b.txt"), "b\n");
      await runGit(["add", "a.txt"], { cwd: repoPath });

      const result = await commitStagedChanges(repoPath, "only a", false);

      expect(result).toEqual({ committed: true, subject: "only a", paths: ["a.txt"] });
    });

    it("reports no commit when the run resolves as empty", async () => {
      const repoPath = await createTempDir("plop-git-commit-result-");
      await initGitRepo(repoPath);
      await writeFile(path.join(repoPath, "a.txt"), "a\n");
      await runGit(["add", "a.txt"], { cwd: repoPath });
      await runGit(["commit", "-m", "base"], { cwd: repoPath });

      const result = await stageChangesAndCommit(
        repoPath,
        { message: "noop", all: true, skipEmpty: true, allowUnrelatedStaged: false },
        false,
      );

      expect(result).toEqual({ committed: false });
    });

    it("reports the paths a merge commit brought in", async () => {
      const repoPath = await createTempDir("plop-git-commit-result-");
      await initGitRepo(repoPath);
      await writeFile(path.join(repoPath, "file.txt"), "base\n");
      await runGit(["add", "file.txt"], { cwd: repoPath });
      await runGit(["commit", "-m", "base"], { cwd: repoPath });
      await runGit(["checkout", "-q", "-b", "side"], { cwd: repoPath });
      await writeFile(path.join(repoPath, "file.txt"), "side\n");
      await runGit(["add", "file.txt"], { cwd: repoPath });
      await runGit(["commit", "-m", "side"], { cwd: repoPath });
      await runGit(["checkout", "-q", "main"], { cwd: repoPath });
      await writeFile(path.join(repoPath, "file.txt"), "main\n");
      await runGit(["add", "file.txt"], { cwd: repoPath });
      await runGit(["commit", "-m", "main"], { cwd: repoPath });
      await expect(runGit(["merge", "side"], { cwd: repoPath })).rejects.toThrow();
      await writeFile(path.join(repoPath, "file.txt"), "main and side\n");
      await runGit(["add", "file.txt"], { cwd: repoPath });

      const result = await stageChangesAndCommit(
        repoPath,
        { message: "merge side", files: "file.txt", skipEmpty: true, allowUnrelatedStaged: false },
        false,
      );

      // A merge is not a diff to git, so the paths come from the first-parent
      // comparison instead of an empty result that would read as "nothing".
      expect(result).toEqual({ committed: true, subject: "merge side", paths: ["file.txt"] });
    });
  });
});
