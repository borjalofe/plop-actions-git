import { parseCommitConfig } from "./lib/commit-config.js";
import { pushCurrentBranch } from "./lib/git-push.js";
import { stageChangesAndCommit } from "./lib/git-stage.js";
import type { GitCommitActionConfig } from "./schemas/git-commit-config.js";

export async function gitCommitAction(
  _answers: unknown,
  config: GitCommitActionConfig & Record<string, unknown>,
): Promise<string> {
  const {
    path: repoPath,
    message,
    verbose,
    skipEmpty,
    files,
    all,
    allowUnrelatedStaged,
    failOnPushError,
  } = parseCommitConfig(config, "gitCommit");

  const result = await stageChangesAndCommit(
    repoPath,
    { message, files, all, skipEmpty, allowUnrelatedStaged },
    verbose,
  );

  if (!result.committed) {
    return "Nothing to commit";
  }

  const pushResult = await pushCurrentBranch(repoPath, verbose);

  if (pushResult.ok) {
    return `Committed and pushed to ${pushResult.remote}/${pushResult.remoteBranch}: ${message}`;
  }

  if (verbose) {
    console.warn(pushResult.warning);
  }

  // The commit already exists at this point: strict mode fails the run on the
  // publication, never on the local history, and a skip is not a failure.
  if (!pushResult.skipped && failOnPushError) {
    throw new Error(pushResult.warning);
  }

  return pushResult.warning;
}
