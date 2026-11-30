import { initializeRepository } from "./lib/git-init.js";
import { formatZodError } from "./lib/zod-error.js";
import { type GitInitActionConfig, gitInitConfigSchema } from "./schemas/git-init-config.js";

/**
 * Create a repository so the other actions have one to work in. Without
 * `initialMessage` it only initializes and leaves the commit to a following
 * `commit` or `commit-and-push` action. `author` seeds the repository identity
 * locally, so a generator can commit without a configured machine identity.
 */
export async function initAction(
  _answers: unknown,
  config: GitInitActionConfig & Record<string, unknown>,
): Promise<string> {
  const parsed = gitInitConfigSchema.safeParse({
    path: config.path ?? process.cwd(),
    initialBranch: config.initialBranch,
    initialMessage: config.initialMessage,
    author: config.author,
    skipIfExists: config.skipIfExists,
    verbose: config.verbose ?? false,
  });

  if (!parsed.success) {
    throw new Error(`Invalid init config: ${formatZodError(parsed.error)}`);
  }

  const {
    path: repoPath,
    initialBranch,
    initialMessage,
    author,
    skipIfExists,
    verbose,
  } = parsed.data;

  const outcome = await initializeRepository({
    repoPath,
    initialBranch,
    initialMessage,
    author,
    skipIfExists,
    verbose,
  });

  if (outcome.kind === "already-initialized") {
    return `Repository already initialized: ${repoPath}`;
  }

  if (outcome.kind === "initialized-and-committed") {
    return `Initialized repository on ${initialBranch} and committed: ${outcome.message}`;
  }

  return `Initialized repository on ${initialBranch}`;
}
