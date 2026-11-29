import { isGitRepository, stageChangesAndCommit } from "./git-stage.js";
import { runGit } from "./run-git.js";

export type InitRepositoryOptions = {
  repoPath: string;
  initialBranch: string;
  initialMessage?: string;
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
  const { repoPath, initialBranch, initialMessage, skipIfExists, verbose } = options;

  if (await isGitRepository(repoPath)) {
    if (skipIfExists) {
      return { kind: "already-initialized" };
    }

    throw new Error(`Repository already initialized: ${repoPath}`);
  }

  await runGit(["init", "-b", initialBranch], { cwd: repoPath, verbose, capture: true });

  if (initialMessage === undefined) {
    return { kind: "initialized" };
  }

  // `skipEmpty: false`: a requested initial commit that cannot be created is a
  // failure, never a silent "Nothing to commit" left for the caller to parse.
  await stageChangesAndCommit(
    repoPath,
    { message: initialMessage, all: true, skipEmpty: false },
    verbose,
  );

  return { kind: "initialized-and-committed", message: initialMessage };
}
