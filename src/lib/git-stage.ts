import { access } from "node:fs/promises";
import path from "node:path";
import { type CommitResult, commitStagedChanges } from "./git-commit.js";
import type { RunGitFailure } from "./run-git.js";
import { runGit } from "./run-git.js";

/**
 * Whether `repoPath` contains git metadata. Uses the same `.git` presence check
 * as upstream tooling; bare repositories and worktrees can bypass it.
 */
export async function isGitRepository(repoPath: string): Promise<boolean> {
  try {
    await access(path.join(repoPath, ".git"));
    return true;
  } catch {
    return false;
  }
}

function normalizeFiles(files: string | string[]): string[] {
  return Array.isArray(files) ? files : [files];
}

async function hasChangesToStage(repoPath: string, verbose: boolean): Promise<boolean> {
  const { stdout } = await runGit(["status", "--porcelain"], {
    cwd: repoPath,
    verbose,
    capture: true,
  });
  return stdout.trim().length > 0;
}

async function stageFiles(
  repoPath: string,
  config: { files?: string | string[]; all?: boolean },
  verbose: boolean,
): Promise<void> {
  if (config.files !== undefined) {
    await runGit(["add", "--", ...normalizeFiles(config.files)], {
      cwd: repoPath,
      verbose,
      capture: true,
    });
    return;
  }

  if (config.all) {
    await runGit(["add", "-A"], { cwd: repoPath, verbose, capture: true });
  }
}

/**
 * Paths in the index, optionally restricted to `files`. Git reports them
 * repository-relative in both cases, so two calls give an exact set difference
 * without this module reimplementing git's pathspec matching.
 */
async function stagedPaths(
  repoPath: string,
  verbose: boolean,
  files?: string[],
): Promise<string[]> {
  const args = ["diff", "--cached", "--name-only", "-z"];
  if (files !== undefined) {
    args.push("--", ...files);
  }
  const { stdout } = await runGit(args, { cwd: repoPath, verbose, capture: true });
  return stdout.split("\0").filter((entry) => entry.length > 0);
}

/**
 * Git refuses `commit -- <paths>` while a merge is in progress ("cannot do a
 * partial commit during a merge"), so the scoped path needs to know. A scope
 * that reached this point with nothing staged outside `files` can commit the
 * index instead, which produces the same commit. Any other exit code is a real
 * failure and must not be read as "no merge".
 */
async function mergeInProgress(repoPath: string, verbose: boolean): Promise<boolean> {
  try {
    await runGit(["rev-parse", "-q", "--verify", "MERGE_HEAD"], {
      cwd: repoPath,
      verbose,
      capture: true,
    });
    return true;
  } catch (error) {
    if ((error as RunGitFailure).exitCode === 1) {
      return false;
    }
    throw error;
  }
}

export type StageCommitConfig = {
  message: string;
  files?: string | string[];
  all?: boolean;
  skipEmpty: boolean;
  allowUnrelatedStaged: boolean;
};

/**
 * Stage and commit in an existing git repository, shared by the `commit` and
 * combined `commit-and-push` actions. Git executes hooks normally; rejected
 * commits retain diagnostics and actionable recovery through commitStagedChanges.
 *
 * A `files`-scoped commit is confined to those paths: the commit takes a
 * pathspec, so index entries outside `files` never enter it. Because the
 * confinement is silent by itself, the same run refuses when the index holds
 * staged paths outside `files`, naming them, unless `allowUnrelatedStaged`
 * accepts them. `all: true` asks for the whole index, so it is not confined and
 * is not prechecked.
 *
 * When `skipEmpty` is true and there is nothing to commit (working tree, or
 * nothing staged within `files`), resolves with `false` instead of failing.
 * When `skipEmpty` is false those cases throw. Never stages and commits invalid
 * input: the repository check runs before any git write.
 *
 * Returns the commit's structured result when a commit was created, and
 * `{ committed: false }` when the run was resolved as empty under `skipEmpty`.
 */
export async function stageChangesAndCommit(
  repoPath: string,
  config: StageCommitConfig,
  verbose = false,
): Promise<CommitResult> {
  if (!(await isGitRepository(repoPath))) {
    throw new Error(`Not a git repository: ${repoPath}`);
  }

  const hasWorkingTreeChanges = await hasChangesToStage(repoPath, verbose);

  if (!hasWorkingTreeChanges && config.skipEmpty) {
    return { committed: false };
  }

  if (!hasWorkingTreeChanges && !config.skipEmpty) {
    throw new Error("Nothing to commit");
  }

  await stageFiles(repoPath, { files: config.files, all: config.all }, verbose);

  const scoped = config.files === undefined ? undefined : normalizeFiles(config.files);
  const staged = await stagedPaths(repoPath, verbose, scoped);

  if (staged.length === 0 && config.skipEmpty) {
    return { committed: false };
  }

  if (staged.length === 0 && !config.skipEmpty) {
    throw new Error("Nothing to commit after staging");
  }

  let stagedOutside: string[] = [];

  if (scoped !== undefined) {
    stagedOutside = (await stagedPaths(repoPath, verbose)).filter(
      (entry) => !staged.includes(entry),
    );

    if (stagedOutside.length > 0 && !config.allowUnrelatedStaged) {
      throw new Error(
        [
          `Refusing to commit: the index holds staged paths outside files: ${stagedOutside.join(", ")}.`,
          "Commit or unstage them, or set allowUnrelatedStaged: true to commit only the listed paths.",
        ].join("\n\n"),
      );
    }
  }

  let commitFiles = scoped;

  if (scoped !== undefined && (await mergeInProgress(repoPath, verbose))) {
    if (stagedOutside.length > 0) {
      throw new Error(
        [
          `Refusing to commit: a merge is in progress and the index holds staged paths outside files: ${stagedOutside.join(", ")}.`,
          "Git cannot take a pathspec for the merge commit. Finish the merge with all: true, or commit or unstage those paths first.",
        ].join("\n\n"),
      );
    }

    commitFiles = undefined;
  }

  return commitStagedChanges(repoPath, config.message, verbose, commitFiles);
}
