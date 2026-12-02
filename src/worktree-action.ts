import { createWorktree } from "./lib/git-worktree.js";
import { formatZodError } from "./lib/zod-error.js";
import {
  type GitWorktreeActionConfig,
  gitWorktreeConfigSchema,
} from "./schemas/git-worktree-config.js";

/**
 * Give one work unit its own checkout of the repository, so several agents or
 * people can edit different parts of one project at the same time. The action
 * only adds a checkout next to the invoking one: it never moves the invoking
 * working tree, never removes a worktree and never forces or detaches.
 */
export async function worktreeAction(
  _answers: unknown,
  config: GitWorktreeActionConfig & Record<string, unknown>,
): Promise<string> {
  const parsed = gitWorktreeConfigSchema.safeParse({
    path: config.path ?? process.cwd(),
    directory: config.directory,
    branch: config.branch,
    create: config.create ?? true,
    startPoint: config.startPoint,
    skipIfExists: config.skipIfExists ?? true,
    verbose: config.verbose ?? false,
  });

  if (!parsed.success) {
    throw new Error(`Invalid worktree config: ${formatZodError(parsed.error)}`);
  }

  const {
    path: repoPath,
    directory,
    branch,
    create,
    startPoint,
    skipIfExists,
    verbose,
  } = parsed.data;

  const outcome = await createWorktree({
    repoPath,
    directory,
    branch,
    create,
    startPoint,
    skipIfExists,
    verbose,
  });

  if (outcome.kind === "created") {
    return `Created worktree ${outcome.directory} on branch ${outcome.branch}`;
  }

  if (outcome.kind === "added") {
    return `Added worktree ${outcome.directory} on branch ${outcome.branch}`;
  }

  return `Worktree ${outcome.directory} already exists on branch ${outcome.branch}`;
}
