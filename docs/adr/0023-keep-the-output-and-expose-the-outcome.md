# 0023. Keep the printed line and expose the structured outcome

- Status: Accepted. Supersedes 0008, amends 0010
- Date: 2026-12-04
- Introduced by: `4394dca` (fail the run on a push error when asked) and
  `7a0db1e` (return a structured result from the commit call), pinned by
  `b701162` (pin strict mode for a failed push)

## Context

0008 froze the action output as a public contract and, as its discarded
alternative, ruled out returning structured objects with one reason: "an action
must return a string to Plop". That reason is false. Plop accepts whatever an
action returns and, when it is not a string, prints it as JSON into the
generator's `path` field. The sentence was kept because that JSON is what a user
would then read instead of a sentence, not because the runtime forbids it.

The cost of the freeze showed up as a real defect. `UpstreamPushOutcome` already
carried `ok`, `skipped` and `detail`, and `src/push-action.ts` flattened all three
into one template literal. A consumer with a failed push could only match the
prefix of a message, and the README already advertised `failOnPushError` for
exactly that consumer while the option did not exist. The commit call had the
mirror problem in the other direction: it returned `void`, so the facts about the
commit it had just created were dropped the moment it was made.

## Decision

The message stays the public contract, and the structured value is exported
beside it instead of replacing it.

- An action still returns the sentence a human reads, and rewording one is still
  a breaking change.
- The facts behind that sentence are reachable through public exports:
  `pushActiveBranchToUpstream`, `pushCurrentBranch`, `PushResult`,
  `UpstreamPushOutcome`, `commitStagedChanges`, `stageChangesAndCommit` and
  `CommitResult`. No consumer parses a message to learn whether a push happened,
  was skipped, or was attempted and failed, nor what a commit contains.
- `failOnPushError` exists on `push` and `commit-and-push`, default `false`. With
  it set, a failed push throws an error carrying exactly the text the warning
  would have returned. A skipped push is never promoted: nothing was attempted,
  so there is no failed publication to protect.
- Strict mode is opt-in because the commit already exists when the push runs, and
  a best-effort generator should not stop there. A consumer that must not read a
  failed publication as a green run says so in its config.

## Alternatives considered

- Return the structured object from the action: it replaces the sentence a user
  reads with JSON in the generator output, which 0008 promised not to do.
- Publish a second, strict action next to the soft one: duplicates the push path
  to carry a boolean, and the README already named the flag.
- Promote every push failure to an exception: aborts an interactive generator
  after a network blip, against 0010's reporting rule.
- Keep the outcome internal and document the message prefixes: the prefixes are
  the load-bearing part of a contract nobody can depend on safely.

## Consequences

- 0008's freeze on the wording stands; its claim that an action cannot expose
  structured data does not.
- 0010's "no push failure is promoted to an exception" holds by default and is
  conditional on `failOnPushError`. Its consequence that a caller can only branch
  on the message no longer holds for the push and commit paths.
- The exported surface becomes a compatibility commitment: renaming an export, or
  a field of `PushResult`, `UpstreamPushOutcome` or `CommitResult`, is a breaking
  change in the same sense as rewording a message.
- `PushResult` gained `skipped`, because the combined action otherwise cannot
  tell a failure from a skip, and 0010 already described that type as if it
  could.
- A command that resolves as empty remains distinguishable: `CommitResult` says
  `committed: false` instead of relying on an action's "Nothing to commit".

## Evidence

- `src/push-action.ts` (the message, and the strict throw after it)
- `src/git-commit-action.ts` (the same for the combined action)
- `src/lib/git-push.ts` (`UpstreamPushOutcome`, `PushResult` with `skipped`)
- `src/lib/git-commit.ts`, `src/lib/git-stage.ts` (`CommitResult`)
- `src/index.ts` (the exported surface)
- `test/git-actions.test.ts` (strict mode and the skip, in both actions)
- `test/git-commit.test.ts` (the structured commit result, including a merge)
- `test/pack-export.test.ts` (the exports survive the built artifact)
