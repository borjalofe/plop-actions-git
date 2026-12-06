# Vendored spec-conformance gate

These two files are copies of the `pr-verify` skill at
`~/.agents/skills/pr-verify/`. The skill is the source of truth; this directory exists
only because a GitHub runner cannot read the skill directory.

| vendored | source |
| --- | --- |
| `verify_pr.py` | `scripts/verify_pr.py` |
| `tests/test_verify_pr.py` | `tests/test_verify_pr.py` |

The copies are byte-identical on purpose. `sync.sh check` compares them with `cmp` and
fails on any difference; `sync.sh refresh` overwrites them from the source.

CI cannot run that check, because the runner has no access to the skill directory. Run it
on a machine that does, before you touch the copy:

```sh
scripts/pr-verify/sync.sh check
PR_VERIFY_SOURCE=/path/to/pr-verify scripts/pr-verify/sync.sh refresh
```

Never edit these files here. Fix the skill, refresh, and commit the result.

`.github/workflows/pr-verify.yml` runs them after `CI` finishes and writes the verdict as
a single pull request comment, which later pushes edit in place. It reports; it never
approves, merges, pushes, or blocks a merge. Fork pull requests are skipped on purpose:
running repository code with a pull-request write token is not acceptable.
