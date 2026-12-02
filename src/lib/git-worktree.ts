import { realpath } from "node:fs/promises";
import path from "node:path";
import { runGit } from "./run-git.js";

/**
 * Which git command produced the checkout. The three cases are the three
 * returned messages: a new branch and its checkout, an existing branch attached
 * to a new checkout, and the checkout that was already there.
 */
export type WorktreeOutcomeKind = "created" | "added" | "unchanged";

export type WorktreeOutcome = {
  kind: WorktreeOutcomeKind;
  directory: string;
  branch: string;
};

export type WorktreeSetup = {
  repoPath: string;
  directory: string;
  branch: string;
  create?: boolean;
  startPoint?: string;
  skipIfExists?: boolean;
  verbose?: boolean;
};

type WorktreeEntry = {
  /** Absolute path git reports for the checkout. */
  path: string;
  /** Full ref of the checked-out branch, absent on a detached worktree. */
  branch?: string;
};

/**
 * Real path of a candidate location, falling back to the real parent plus the
 * leaf name. The leaf usually does not exist yet, and a symlinked temp
 * directory must not make two names for one location look different.
 */
async function canonicalPath(candidate: string): Promise<string> {
  try {
    return await realpath(candidate);
  } catch {
    try {
      return path.join(await realpath(path.dirname(candidate)), path.basename(candidate));
    } catch {
      return path.resolve(candidate);
    }
  }
}

/**
 * Repository root the `path` belongs to. A subdirectory of a repository is
 * resolved to its root, so a worktree requested for it is judged against the
 * whole repository, not against the directory the action was pointed at.
 */
async function repositoryRoot(repoPath: string, verbose: boolean): Promise<string> {
  const { stdout } = await runGit(["rev-parse", "--show-toplevel"], { cwd: repoPath, verbose });
  const root = stdout.trim();
  if (root.length === 0) {
    throw new Error(`Cannot resolve the repository root of ${repoPath}: git reported no work tree`);
  }
  return root;
}

/**
 * Registered worktrees of this repository, parsed from `git worktree list
 * --porcelain`. Both guards below read git, not state this action keeps.
 */
async function listWorktrees(repoPath: string, verbose: boolean): Promise<WorktreeEntry[]> {
  const { stdout } = await runGit(["worktree", "list", "--porcelain"], {
    cwd: repoPath,
    verbose,
  });

  const entries: WorktreeEntry[] = [];
  for (const block of stdout.split("\n\n")) {
    const lines = block
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    const worktreeLine = lines.find((line) => line.startsWith("worktree "));
    if (worktreeLine === undefined) {
      continue;
    }
    const branchLine = lines.find((line) => line.startsWith("branch "));
    entries.push({
      path: await canonicalPath(worktreeLine.slice("worktree ".length)),
      branch: branchLine?.slice("branch ".length),
    });
  }

  return entries;
}

/**
 * Give one work unit its own checkout of this repository.
 *
 * `create: true` runs `git worktree add -b <branch> <directory> <startPoint>`,
 * so the branch and its checkout are created together. `create: false` runs
 * `git worktree add <directory> <branch>` and never reads `startPoint`.
 *
 * Both guards run before any write and both read `git worktree list
 * --porcelain`: a directory inside the repository root is refused, because a
 * worktree there looks like untracked content to git and a following commit
 * with `all: true` would stage it, and a branch already checked out elsewhere
 * is refused with both paths named instead of git's bare exit code.
 *
 * The action only ever adds a checkout: it never moves the invoking working
 * tree, never removes a worktree, and never passes `--force` or `--detach`.
 */
export async function createWorktree(setup: WorktreeSetup): Promise<WorktreeOutcome> {
  const { repoPath, branch, create = true, skipIfExists = true, verbose = false } = setup;
  const startPoint = setup.startPoint ?? "HEAD";

  const rootPath = await repositoryRoot(repoPath, verbose);
  const root = await canonicalPath(rootPath);
  const directory = await canonicalPath(path.resolve(repoPath, setup.directory));

  if (directory === root || directory.startsWith(`${root}${path.sep}`)) {
    throw new Error(
      `Cannot add worktree ${directory} on branch ${branch} inside the repository root ${root}: a worktree there looks like untracked content to git and a following commit with all: true would stage it; choose a directory outside ${root}`,
    );
  }

  const worktrees = await listWorktrees(repoPath, verbose);
  const requestedRef = `refs/heads/${branch}`;

  const existing = worktrees.find((entry) => entry.path === directory);
  if (existing !== undefined && existing.branch === requestedRef) {
    if (skipIfExists) {
      return { kind: "unchanged", directory, branch };
    }
    throw new Error(`Worktree ${directory} already exists on branch ${branch}`);
  }

  const occupied = worktrees.find(
    (entry) => entry.branch === requestedRef && entry.path !== directory,
  );
  if (occupied !== undefined) {
    throw new Error(
      `Branch ${branch} is already checked out in worktree ${occupied.path}; cannot add ${directory} on the same branch: check out another branch in that worktree or choose a different branch for ${directory}`,
    );
  }

  if (create) {
    await runGit(["worktree", "add", "-b", branch, directory, startPoint], {
      cwd: repoPath,
      verbose,
    });
    return { kind: "created", directory, branch };
  }

  await runGit(["worktree", "add", directory, branch], { cwd: repoPath, verbose });
  return { kind: "added", directory, branch };
}
