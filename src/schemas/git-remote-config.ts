import { z } from "zod";

/**
 * Shape of the remote an action configures. `url` is required and is written
 * verbatim: the action never parses a host, never validates that the URL is
 * reachable and never substitutes a default, so an unreachable URL fails later
 * at push time with git's own diagnostics.
 */
export const gitRemoteConfigSchema = z.object({
  path: z.string().min(1),
  name: z.string().trim().min(1).default("origin"),
  url: z.string().trim().min(1),
  branch: z.string().trim().min(1).optional(),
  verbose: z.boolean().default(false),
});

export type GitRemoteConfig = z.infer<typeof gitRemoteConfigSchema>;

export type GitRemoteActionConfig = {
  path?: string;
  name?: string;
  url: string;
  branch?: string;
  verbose?: boolean;
};
