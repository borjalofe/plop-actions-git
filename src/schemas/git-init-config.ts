import { z } from "zod";

/**
 * Identity of the commits a generator author writes. `name@host` is the shape
 * git itself accepts, which keeps a machine-local address such as
 * `generator@localhost` valid and rejects a value that would fail at commit
 * time.
 */
const authorSchema = z.object({
  name: z.string().trim().min(1),
  email: z
    .string()
    .trim()
    .min(1)
    .regex(/^[^\s@]+@[^\s@]+$/, "must look like name@host"),
});

/**
 * Commit identity written into the repository this action creates, exposed as
 * `author.name` and `author.email`. Local scope only: the action never reads or
 * writes global or system configuration. Both fields are required together, so a
 * partial author is a config error rather than a half-seeded repository.
 */
export type GitInitAuthor = z.infer<typeof authorSchema>;

export const gitInitConfigSchema = z.object({
  path: z.string().min(1),
  initialBranch: z.string().trim().min(1).default("main"),
  initialMessage: z.string().trim().min(1).optional(),
  author: authorSchema.optional(),
  skipIfExists: z.boolean().default(true),
  verbose: z.boolean().default(false),
});

export type GitInitConfig = z.infer<typeof gitInitConfigSchema>;

export type GitInitActionConfig = {
  path?: string;
  initialBranch?: string;
  initialMessage?: string;
  author?: { name?: string; email?: string };
  skipIfExists?: boolean;
  verbose?: boolean;
};
