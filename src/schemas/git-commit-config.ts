import { z } from "zod";

export const gitCommitConfigSchema = z
  .object({
    path: z.string().min(1),
    message: z.string().trim().min(1),
    files: z.union([z.string().min(1), z.array(z.string().min(1)).min(1)]).optional(),
    all: z.boolean().optional(),
    // Confinement is silent on its own, so a `files` commit refuses an index
    // that holds paths outside `files`. This flag accepts them and commits the
    // listed paths only. It has no meaning with `all: true`, which asks for the
    // whole index.
    allowUnrelatedStaged: z.boolean().default(false),
    // Only the combined action pushes, so this has no meaning for `commit`.
    // A failed push is reported and the run continues by default; strict mode
    // fails the run, and a skipped push is not a failure in either mode.
    failOnPushError: z.boolean().default(false),
    verbose: z.boolean().default(false),
    skipEmpty: z.boolean().default(true),
  })
  .refine((data) => (data.files !== undefined) !== (data.all === true), {
    message: "Provide either files or all: true, not both or neither",
  });

export type GitCommitConfig = z.infer<typeof gitCommitConfigSchema>;

export type GitCommitActionConfig = {
  path?: string;
  message?: string;
  files?: string | string[];
  all?: boolean;
  allowUnrelatedStaged?: boolean;
  failOnPushError?: boolean;
  verbose?: boolean;
  skipEmpty?: boolean;
};
