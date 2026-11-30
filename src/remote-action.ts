import { configureRemote } from "./lib/git-remote.js";
import { formatZodError } from "./lib/zod-error.js";
import { type GitRemoteActionConfig, gitRemoteConfigSchema } from "./schemas/git-remote-config.js";

/**
 * Configure the remote and the upstream of the active branch, so the push and
 * commit-and-push actions have a destination to publish to. No network call is
 * made: the remote is only recorded in the repository configuration.
 */
export async function remoteAction(
  _answers: unknown,
  config: GitRemoteActionConfig & Record<string, unknown>,
): Promise<string> {
  const parsed = gitRemoteConfigSchema.safeParse({
    path: config.path ?? process.cwd(),
    name: config.name,
    url: config.url,
    branch: config.branch,
    verbose: config.verbose ?? false,
  });

  if (!parsed.success) {
    throw new Error(`Invalid remote config: ${formatZodError(parsed.error)}`);
  }

  const { path: repoPath, name, url, branch, verbose } = parsed.data;

  const outcome = await configureRemote({ repoPath, name, url, branch, verbose });

  if (outcome.kind === "unchanged") {
    return `Remote ${outcome.name} already points at ${outcome.url}; upstream ${outcome.name}/${outcome.branch}`;
  }

  if (outcome.kind === "configured") {
    return `Configured remote ${outcome.name} -> ${outcome.url}; upstream ${outcome.name}/${outcome.branch}`;
  }

  return `Updated remote ${outcome.name} -> ${outcome.url}; upstream ${outcome.name}/${outcome.branch}`;
}
