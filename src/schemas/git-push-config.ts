import { z } from "zod";

export const gitPushConfigSchema = z.object({
  path: z.string().min(1),
  // A failed push is reported and the run continues by default. Strict mode is
  // for consumers that must not see a green run after a failed publication. A
  // skipped push is not a failure in either mode.
  failOnPushError: z.boolean().default(false),
  verbose: z.boolean().default(false),
});

export type GitPushConfig = z.infer<typeof gitPushConfigSchema>;

export type GitPushActionConfig = {
  path?: string;
  failOnPushError?: boolean;
  verbose?: boolean;
};
