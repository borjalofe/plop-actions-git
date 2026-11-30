import { currentBranch } from "./git-push.js";
import { runGit } from "./run-git.js";

/**
 * What the action did to the remote itself, before the upstream keys are
 * written. The three cases are the three returned messages.
 */
export type RemoteOutcomeKind = "configured" | "updated" | "unchanged";

export type RemoteOutcome = {
  kind: RemoteOutcomeKind;
  name: string;
  url: string;
  branch: string;
};

export type RemoteSetup = {
  repoPath: string;
  name: string;
  url: string;
  branch?: string;
  verbose?: boolean;
};

/**
 * URL a configured remote points at, or null when the remote does not exist.
 */
async function remoteUrl(repoPath: string, name: string, verbose: boolean): Promise<string | null> {
  try {
    const { stdout } = await runGit(["remote", "get-url", name], { cwd: repoPath, verbose });
    const url = stdout.trim();
    return url.length > 0 ? url : null;
  } catch {
    return null;
  }
}

/**
 * Make the active branch publishable.
 *
 * The remote is created or repointed, and the two keys the push resolver reads
 * (`branch.<branch>.remote` and `branch.<branch>.merge`) are written so the
 * following push publishes to exactly that destination. The remote name and the
 * remote branch name are never assumed beyond the branch the action publishes.
 *
 * The branch is resolved before any write, so a detached HEAD fails without
 * leaving a remote behind (the abort-before-the-effect rule). Nothing here
 * contacts a network: `git remote add` and `git remote set-url` are local
 * operations, and an unreachable URL is a later push failure, not a
 * configuration failure. Every git failure is raised with git's diagnostics.
 */
export async function configureRemote(setup: RemoteSetup): Promise<RemoteOutcome> {
  const { repoPath, name, url, verbose = false } = setup;

  const branch = setup.branch ?? (await currentBranch(repoPath, verbose));
  if (branch === null) {
    throw new Error(
      "Cannot configure a remote on a detached HEAD: pass branch in the remote config or check out a branch",
    );
  }

  const existing = await remoteUrl(repoPath, name, verbose);

  let kind: RemoteOutcomeKind;
  if (existing === null) {
    await runGit(["remote", "add", name, url], { cwd: repoPath, verbose });
    kind = "configured";
  } else if (existing === url) {
    kind = "unchanged";
  } else {
    await runGit(["remote", "set-url", name, url], { cwd: repoPath, verbose });
    kind = "updated";
  }

  await runGit(["config", `branch.${branch}.remote`, name], { cwd: repoPath, verbose });
  await runGit(["config", `branch.${branch}.merge`, `refs/heads/${branch}`], {
    cwd: repoPath,
    verbose,
  });

  return { kind, name, url, branch };
}
