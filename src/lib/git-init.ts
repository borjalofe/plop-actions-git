import { access } from "node:fs/promises";
import type { GitInitAuthor } from "../schemas/git-init-config.js";
import { isGitRepository, stageChangesAndCommit } from "./git-stage.js";
import { runGit } from "./run-git.js";

export type InitRepositoryOptions = {
  repoPath: string;
  initialBranch: string;
  initialMessage?: string;
  author?: GitInitAuthor;
  skipIfExists: boolean;
  verbose: boolean;
};

export type InitRepositoryOutcome =
  | { kind: "already-initialized" }
  | { kind: "initialized" }
  | { kind: "initialized-and-committed"; message: string };

/**
 * Create the repository the other actions need, inverting the precondition of
 * ADR 0007: instead of requiring `path/.git`, it creates it. The inverse check
 * lives here rather than generalizing the precondition, because only `init`
 * runs before a repository exists.
 *
 * `git init -b` chooses the first branch explicitly instead of inheriting the
 * machine's `init.defaultBranch`. When `initialMessage` is present the initial
 * commit goes through the shared staging module, so one staging path covers
 * this commit too and a rejected pre-commit hook keeps its diagnostics.
 */
export async function initializeRepository(
  options: InitRepositoryOptions,
): Promise<InitRepositoryOutcome> {
  const { repoPath, initialBranch, initialMessage, author, skipIfExists, verbose } = options;

  // `git init` is spawned with the target as its working directory, so a path
  // that does not exist surfaces as `spawn git ENOENT`, which names neither the
  // path nor the problem. Name the path before git is ever started.
  try {
    await access(repoPath);
  } catch {
    throw new Error(`Repository path does not exist: ${repoPath}`);
  }

  if (await isGitRepository(repoPath)) {
    if (skipIfExists) {
      return { kind: "already-initialized" };
    }

    throw new Error(`Repository already initialized: ${repoPath}`);
  }

  await runGit(["init", "-b", initialBranch], { cwd: repoPath, verbose, capture: true });

  if (author !== undefined) {
    await seedIdentity(repoPath, author, verbose);
  }

  if (initialMessage === undefined) {
    return { kind: "initialized" };
  }

  // `skipEmpty: false`: a requested initial commit that cannot be created is a
  // failure, never a silent "Nothing to commit" left for the caller to parse.
  await stageChangesAndCommit(
    repoPath,
    { message: initialMessage, all: true, skipEmpty: false, allowUnrelatedStaged: false },
    verbose,
  );

  return { kind: "initialized-and-committed", message: initialMessage };
}

/**
 * Write the identity into the repository config. No scope flag means the local
 * config of the repository just created, which is why this runs after `git init`
 * and never passes `--global` or `--system`: a generator may not mutate the
 * operator's user-wide configuration.
 *
 * Seeding happens before the initial commit so the same values serve a commit
 * this action creates and a `commit` action that follows it.
 */
async function seedIdentity(
  repoPath: string,
  author: GitInitAuthor,
  verbose: boolean,
): Promise<void> {
  await runGit(["config", "user.name", author.name], { cwd: repoPath, verbose, capture: true });
  await runGit(["config", "user.email", author.email], { cwd: repoPath, verbose, capture: true });
}
