import { access, constants } from "node:fs/promises";
import path from "node:path";
import { type RunGitFailure, runGit } from "./run-git.js";

const DEFAULT_HOOKS_DIR = ".git/hooks";
const PRE_COMMIT_HOOK = "pre-commit";
const GIT_ISSUED_FAILURE = /^\s*(?:fatal|error): /m;

/**
 * Pre-commit hooks run because the commit call is a plain `git commit`: git
 * itself executes the configured hooks and honors `core.hooksPath`. Nothing
 * here runs hooks manually or bypasses them.
 */
async function preCommitHookExists(repoPath: string): Promise<boolean> {
  let hooksPath = DEFAULT_HOOKS_DIR;
  try {
    const { stdout } = await runGit(["config", "--get", "core.hooksPath"], {
      cwd: repoPath,
      // Always quiet: verbose mode must not stream this internal lookup's
      // configuration value, and its result must not be lost to streaming.
      capture: true,
    });
    const configured = stdout.trim();
    if (configured.length > 0) {
      hooksPath = configured;
    }
  } catch {
    // core.hooksPath unset; git falls back to the default hooks directory.
  }

  const hookFile = path.isAbsolute(hooksPath)
    ? path.join(hooksPath, PRE_COMMIT_HOOK)
    : path.join(repoPath, hooksPath, PRE_COMMIT_HOOK);

  try {
    await access(hookFile, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function hookDiagnostics(failure: RunGitFailure): string {
  const stderr = failure.stderr?.trim() ?? "";
  const stdout = failure.stdout?.trim() ?? "";
  return stderr.length > 0 ? stderr : stdout;
}

async function commitRejection(repoPath: string, failure: RunGitFailure): Promise<Error> {
  const diagnostics = hookDiagnostics(failure);
  const output = `${failure.stderr ?? ""}\n${failure.stdout ?? ""}`;
  // Git prints no message of its own when a hook exits non-zero. A
  // `fatal:` / `error:` line therefore identifies a failure git itself
  // raised; it must not be claimed to be a hook rejection.
  const gitIssued = GIT_ISSUED_FAILURE.test(output);
  const exitCode = failure.exitCode ?? "unknown";

  let headline: string;
  let recovery: string;
  if (!gitIssued && (await preCommitHookExists(repoPath))) {
    headline = "git commit was rejected by the pre-commit hook";
    recovery =
      "Fix the hook issues, inspect git status, re-stage any files the hook modified, then run the gitCommit action again.";
  } else {
    headline = "git commit failed";
    recovery =
      "Inspect git status, resolve the reported git issue, then run the gitCommit action again.";
  }

  const parts = [`${headline} (exit code ${exitCode}).`, recovery];
  if (diagnostics.length > 0) {
    parts.push(diagnostics);
  }
  return new Error(parts.join("\n\n"));
}

/**
 * What a commit call produced: whether git created a commit, its subject, and
 * the paths it contains. `committed: false` is never a guess, it is the
 * caller's own empty-run decision; a commit git refuses throws instead.
 */
export type CommitResult =
  | { committed: false }
  | { committed: true; subject: string; paths: string[] };

/**
 * Paths the commit contains relative to its first parent. Git does not present
 * a merge as a diff, so a merge is compared against its first parent explicitly
 * instead of reporting no paths at all, and `--root` is what makes the first
 * commit of a repository report its files rather than nothing.
 */
async function committedPaths(repoPath: string): Promise<string[]> {
  const { stdout: parents } = await runGit(["rev-list", "--parents", "-n", "1", "HEAD"], {
    cwd: repoPath,
    capture: true,
  });
  const isMerge = parents.trim().split(/\s+/).length > 2;
  const args = isMerge
    ? ["diff", "--name-only", "-z", "HEAD^1", "HEAD"]
    : ["diff-tree", "-r", "--name-only", "-z", "--no-commit-id", "--root", "HEAD"];
  const { stdout } = await runGit(args, { cwd: repoPath, capture: true });
  return stdout.split("\0").filter((entry) => entry.length > 0);
}

/**
 * Create the commit for already staged changes through real git so
 * configured pre-commit hooks execute. A rejected hook rejects this call:
 * the returned error keeps the hook's stdout/stderr diagnostics and explains
 * the recovery steps (fix hook issues, inspect git status, re-stage files the
 * hook modified, rerun). It never recommends bypassing hooks.
 *
 * When `files` is provided the commit carries that pathspec, so the commit
 * contains those paths and nothing else from the index.
 *
 * The returned paths are read back from the commit itself rather than echoed
 * from the request, so an `all` commit reports what it actually took. A merge
 * is not a diff to git, so the first-parent comparison is what names the paths
 * a merge commit brought in; without it a merge would report nothing.
 */
export async function commitStagedChanges(
  repoPath: string,
  message: string,
  verbose: boolean,
  files?: string[],
): Promise<CommitResult> {
  const args = ["commit", "-m", message];
  if (files !== undefined && files.length > 0) {
    args.push("--", ...files);
  }

  try {
    await runGit(args, { cwd: repoPath, verbose, capture: true });
  } catch (error) {
    const failure = error as RunGitFailure;
    if (error instanceof Error && typeof failure.stderr === "string") {
      throw await commitRejection(repoPath, failure);
    }
    throw error;
  }

  // Always quiet: verbose mode streams the commit's own output, and these
  // read-backs are the result being assembled, not terminal feedback.
  const { stdout: subject } = await runGit(["log", "-1", "--pretty=%s"], {
    cwd: repoPath,
    capture: true,
  });

  return {
    committed: true,
    subject: subject.trim(),
    paths: await committedPaths(repoPath),
  };
}
