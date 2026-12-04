import type { CustomActionFunction, NodePlopAPI } from "node-plop";
import { commitAction } from "./commit-action.js";
import { gitCommitAction } from "./git-commit-action.js";
import { initAction } from "./init-action.js";
import { pushAction } from "./push-action.js";
import { remoteAction } from "./remote-action.js";
import {
  type GitCommitActionConfig,
  type GitCommitConfig,
  gitCommitConfigSchema,
} from "./schemas/git-commit-config.js";
import {
  type GitInitActionConfig,
  type GitInitAuthor,
  type GitInitConfig,
  gitInitConfigSchema,
} from "./schemas/git-init-config.js";
import {
  type GitPushActionConfig,
  type GitPushConfig,
  gitPushConfigSchema,
} from "./schemas/git-push-config.js";
import {
  type GitRemoteActionConfig,
  type GitRemoteConfig,
  gitRemoteConfigSchema,
} from "./schemas/git-remote-config.js";
import {
  type GitWorktreeActionConfig,
  type GitWorktreeConfig,
  gitWorktreeConfigSchema,
} from "./schemas/git-worktree-config.js";
import { worktreeAction } from "./worktree-action.js";

export type { CommitResult } from "./lib/git-commit.js";
export { commitStagedChanges } from "./lib/git-commit.js";
export type { PushResult, UpstreamPushOutcome } from "./lib/git-push.js";
export { pushActiveBranchToUpstream, pushCurrentBranch } from "./lib/git-push.js";
export type { StageCommitConfig } from "./lib/git-stage.js";
export { stageChangesAndCommit } from "./lib/git-stage.js";
export type {
  GitCommitActionConfig,
  GitCommitConfig,
  GitInitActionConfig,
  GitInitAuthor,
  GitInitConfig,
  GitPushActionConfig,
  GitPushConfig,
  GitRemoteActionConfig,
  GitRemoteConfig,
  GitWorktreeActionConfig,
  GitWorktreeConfig,
};
export {
  commitAction,
  gitCommitAction,
  gitCommitConfigSchema,
  gitInitConfigSchema,
  gitPushConfigSchema,
  gitRemoteConfigSchema,
  gitWorktreeConfigSchema,
  initAction,
  pushAction,
  remoteAction,
  worktreeAction,
};

export default function registerGitCommitPack(plop: NodePlopAPI): void {
  plop.setDefaultInclude({ actionTypes: true });
  plop.setActionType("init", initAction as CustomActionFunction);
  plop.setActionType("commit", commitAction as CustomActionFunction);
  plop.setActionType("push", pushAction as CustomActionFunction);
  plop.setActionType("remote", remoteAction as CustomActionFunction);
  plop.setActionType("worktree", worktreeAction as CustomActionFunction);
  plop.setActionType("commit-and-push", gitCommitAction as CustomActionFunction);
  plop.setActionType("gitCommit", gitCommitAction as CustomActionFunction);
}
