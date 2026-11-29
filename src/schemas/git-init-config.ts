import { z } from "zod";

export const gitInitConfigSchema = z.object({
  path: z.string().min(1),
  initialBranch: z.string().trim().min(1).default("main"),
  initialMessage: z.string().trim().min(1).optional(),
  skipIfExists: z.boolean().default(true),
  verbose: z.boolean().default(false),
});

export type GitInitConfig = z.infer<typeof gitInitConfigSchema>;

export type GitInitActionConfig = {
  path?: string;
  initialBranch?: string;
  initialMessage?: string;
  skipIfExists?: boolean;
  verbose?: boolean;
};
