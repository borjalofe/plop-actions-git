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
};
export {
  commitAction,
  gitCommitAction,
  gitCommitConfigSchema,
  gitInitConfigSchema,
  gitPushConfigSchema,
  gitRemoteConfigSchema,
  initAction,
  pushAction,
  remoteAction,
};

export default function registerGitCommitPack(plop: NodePlopAPI): void {
  plop.setDefaultInclude({ actionTypes: true });
  plop.setActionType("init", initAction as CustomActionFunction);
  plop.setActionType("commit", commitAction as CustomActionFunction);
  plop.setActionType("push", pushAction as CustomActionFunction);
  plop.setActionType("remote", remoteAction as CustomActionFunction);
  plop.setActionType("commit-and-push", gitCommitAction as CustomActionFunction);
  plop.setActionType("gitCommit", gitCommitAction as CustomActionFunction);
}
