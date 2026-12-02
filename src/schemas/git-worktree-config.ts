import { z } from "zod";

/**
 * Shape of the checkout an action creates next to the invoking repository.
 * `directory` is resolved against `path` when it is relative, and is required:
 * the action never invents a location. `startPoint` is read only when `create`
 * is true, so a config that attaches an existing branch never needs it.
 */
export const gitWorktreeConfigSchema = z.object({
  path: z.string().min(1),
  directory: z.string().trim().min(1),
  branch: z.string().trim().min(1),
  create: z.boolean().default(true),
  startPoint: z.string().trim().min(1).optional(),
  skipIfExists: z.boolean().default(true),
  verbose: z.boolean().default(false),
});

export type GitWorktreeConfig = z.infer<typeof gitWorktreeConfigSchema>;

export type GitWorktreeActionConfig = {
  path?: string;
  directory: string;
  branch: string;
  create?: boolean;
  startPoint?: string;
  skipIfExists?: boolean;
  verbose?: boolean;
};
