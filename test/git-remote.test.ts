import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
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

async function createBareDir(): Promise<string> {
  const dir = await createTempDir("plop-git-remote-bare-");
  await runGit(["init", "--bare", "-b", "main"], { cwd: dir });
  return dir;
}

async function createRepo(prefix = "plop-git-remote-repo-", branch = "main"): Promise<string> {
  const dir = await createTempDir(prefix);
  await runGit(["init", "-b", branch], { cwd: dir });
  await runGit(["config", "user.email", "test@example.com"], { cwd: dir });
  await runGit(["config", "user.name", "Test User"], { cwd: dir });
  return dir;
}

async function commitAll(repoPath: string, message: string): Promise<void> {
  await runGit(["add", "-A"], { cwd: repoPath });
  await runGit(["commit", "-m", message], { cwd: repoPath });
}

async function configValue(repoPath: string, key: string): Promise<string | null> {
  try {
    const { stdout } = await runGit(["config", "--get", key], { cwd: repoPath });
    const value = stdout.trim();
    return value.length > 0 ? value : null;
  } catch {
    return null;
  }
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

describe("remote action", () => {
  it("adds a remote that does not exist and reports the configured form", async () => {
    const repoPath = await createRepo();
    const bareDir = await createBareDir();

    const run = await action("remote");
    const message = await run({}, { path: repoPath, url: bareDir });

    expect(message).toBe(`Configured remote origin -> ${bareDir}; upstream origin/main`);
    const added = await runGit(["remote", "get-url", "origin"], { cwd: repoPath });
    expect(added.stdout.trim()).toBe(bareDir);
  });

  it("replaces the URL of an existing remote and reports the updated form", async () => {
    const repoPath = await createRepo();
    const first = await createBareDir();
    const second = await createBareDir();
    await runGit(["remote", "add", "origin", first], { cwd: repoPath });

    const run = await action("remote");
    const message = await run({}, { path: repoPath, url: second });

    expect(message).toBe(`Updated remote origin -> ${second}; upstream origin/main`);
    const updated = await runGit(["remote", "get-url", "origin"], { cwd: repoPath });
    expect(updated.stdout.trim()).toBe(second);
  });

  it("writes nothing when the remote already points at the URL and reports it", async () => {
    const repoPath = await createRepo();
    const bareDir = await createBareDir();
    await runGit(["remote", "add", "origin", bareDir], { cwd: repoPath });
    const before = await readFile(path.join(repoPath, ".git", "config"), "utf8");

    const run = await action("remote");
    const message = await run({}, { path: repoPath, url: bareDir });

    expect(message).toBe(`Remote origin already points at ${bareDir}; upstream origin/main`);
    const after = await readFile(path.join(repoPath, ".git", "config"), "utf8");
    const remoteSections = after.split('[remote "origin"]').length - 1;
    expect(remoteSections).toBe(1);
    expect(after).toContain(`url = ${bareDir}`);
    expect(after.length).toBeGreaterThan(0);
    expect(before).toContain(`url = ${bareDir}`);
  });

  it("writes the upstream keys the push action resolves and publishes nothing", async () => {
    const repoPath = await createRepo();
    const bareDir = await createBareDir();
    await writeFile(path.join(repoPath, "file.txt"), "content\n");
    await commitAll(repoPath, "local only");

    const run = await action("remote");
    await run({}, { path: repoPath, url: bareDir });

    expect(await configValue(repoPath, "branch.main.remote")).toBe("origin");
    expect(await configValue(repoPath, "branch.main.merge")).toBe("refs/heads/main");
    await expect(
      runGit(["rev-parse", "--verify", "refs/heads/main"], { cwd: bareDir }),
    ).rejects.toThrow();
  });

  it("honors name and branch for the remote and for the upstream keys", async () => {
    const repoPath = await createRepo();
    const bareDir = await createBareDir();

    const run = await action("remote");
    const message = await run(
      {},
      { path: repoPath, url: bareDir, name: "forgejo", branch: "trunk" },
    );

    expect(message).toBe(`Configured remote forgejo -> ${bareDir}; upstream forgejo/trunk`);
    const url = await runGit(["remote", "get-url", "forgejo"], { cwd: repoPath });
    expect(url.stdout.trim()).toBe(bareDir);
    expect(await configValue(repoPath, "branch.trunk.remote")).toBe("forgejo");
    expect(await configValue(repoPath, "branch.trunk.merge")).toBe("refs/heads/trunk");
  });

  it("rejects a detached HEAD before touching the repository", async () => {
    const repoPath = await createRepo();
    const bareDir = await createBareDir();
    await runGit(["commit", "--allow-empty", "-m", "base"], { cwd: repoPath });
    const { stdout: head } = await runGit(["rev-parse", "HEAD"], { cwd: repoPath });
    await runGit(["checkout", head.trim()], { cwd: repoPath });

    const run = await action("remote");
    await expect(run({}, { path: repoPath, url: bareDir })).rejects.toThrow(/detached/i);

    const remotes = await runGit(["remote"], { cwd: repoPath });
    expect(remotes.stdout.trim()).toBe("");
    expect(await configValue(repoPath, "branch.main.remote")).toBeNull();
    expect(await configValue(repoPath, "branch.main.merge")).toBeNull();
  });

  it("throws an actionable config error when url is missing", async () => {
    const repoPath = await createRepo();

    const run = await action("remote");
    await expect(run({}, { path: repoPath })).rejects.toThrow("Invalid remote config");
  });

  it("publishes a generated repository in one run: init, remote, commit-and-push", async () => {
    const bareDir = await createBareDir();
    const target = await createTempDir("plop-git-remote-generated-");
    await writeFile(path.join(target, "package.json"), "{}\n");

    const init = await action("init");
    const initialized = await init(
      {},
      {
        path: target,
        initialMessage: "Initial commit",
        author: { name: "Plop Generator", email: "generator@localhost" },
      },
    );
    expect(initialized).toBe("Initialized repository on main and committed: Initial commit");

    const remote = await action("remote");
    const configured = await remote({}, { path: target, url: bareDir });
    expect(configured).toBe(`Configured remote origin -> ${bareDir}; upstream origin/main`);

    const combined = await action("commit-and-push");
    await writeFile(path.join(target, "README.md"), "# generated\n");
    const pushed = await combined({}, { path: target, message: "feat: publish", all: true });
    expect(pushed).toBe("Committed and pushed to origin/main: feat: publish");

    const published = await runGit(["log", "-1", "--pretty=format:%s", "refs/heads/main"], {
      cwd: bareDir,
    });
    expect(published.stdout.trim()).toBe("feat: publish");

    const push = await action("push");
    expect(await push({}, { path: target })).toBe("Pushed to origin/main");
  });
});
