#!/usr/bin/env python3
"""The workflow and the gate must agree on the strings nobody would notice drifting.

An independent verifier found that the first version of this workflow would have failed
before writing a verdict: the job called the actions API without `actions: read`, so the
step got a 403, the check went red, and a red check is exactly what the gate must never
exclude afterwards. None of that is visible by reading the gate or the workflow alone;
only the coupling is wrong. These assertions pin the coupling, so a rename on one side
fails here instead of on the first real pull request.

The workflow is read as text rather than parsed: these are wiring strings, and adding a
YAML dependency to a suite that must run offline on a bare runner would cost more than
it proves. Every assertion names what it pins, and fails loudly if its anchor is gone, so
rewriting the workflow forces a deliberate update here.
"""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

WORKFLOW = Path(__file__).resolve().parent.parent.parent.parent / ".github" / "workflows" / "pr-verify.yml"


def text() -> str:
    return WORKFLOW.read_text(encoding="utf-8")


def job_name(source: str) -> str:
    """The `name:` of the one job, which becomes the check run name."""
    lines = source.splitlines()
    for index, line in enumerate(lines):
        if line.strip() == "verify:":
            for following in lines[index + 1 :]:
                stripped = following.strip()
                if stripped.startswith("name:"):
                    return stripped.split(":", 1)[1].strip()
                if stripped and not stripped.startswith("#") and not following.startswith("    "):
                    break
    raise AssertionError("no job name found in the workflow")


class WorkflowWiringTest(unittest.TestCase):
    def setUp(self):
        self.source = text()

    def test_the_workflow_exists_where_the_workflow_folder_expects_it(self):
        self.assertTrue(WORKFLOW.is_file(), f"missing workflow: {WORKFLOW}")

    def test_the_job_reads_the_actions_api_it_calls(self):
        # Without `actions: read` the resolve step gets a 403 on a real run.
        self.assertIn("actions: read", self.source)
        self.assertIn("/actions/runs/", self.source)

    def test_the_excluded_check_name_is_the_job_name(self):
        # A rename on either side silently stops excluding the gate's own check.
        name = job_name(self.source)
        self.assertIn(f'--ignore-check "{name}"', self.source)

    def test_the_verdict_never_becomes_the_job_conclusion(self):
        # The last line after recording the exit code is `exit 0`: a BLOCK verdict must not
        # paint this check red, or the next run reads that red as a failed CI.
        tail = self.source.split("Publish the verdict", 1)[1]
        self.assertIn("code=$?", tail)
        self.assertEqual(tail.rstrip().splitlines()[-1].strip(), "exit 0")

    def test_it_runs_after_ci_and_not_inside_it(self):
        # On `pull_request` the gate reads its own in-progress check and escalates.
        self.assertIn("workflow_run:", self.source)
        self.assertIn("workflows: [CI]", self.source)
        self.assertNotIn("pull_request:", self.source)
        self.assertNotIn("pull_request_target", self.source)

    def test_fork_pull_requests_are_skipped(self):
        # Running repository code with a pull-request write token is not acceptable.
        self.assertIn("head_repository.full_name == github.repository", self.source)

    def test_run_checks_always_has_a_work_tree(self):
        # `--run-checks` without `--work-tree` is a usage error by design, so the two must
        # appear in the same logical command, not merely somewhere in the same file.
        logical = self.source.replace("\\\n", " ")
        commands = [line for line in logical.splitlines() if "--run-checks" in line]
        self.assertTrue(commands, "no command passes --run-checks")
        for command in commands:
            with self.subTest(command=command.strip()):
                self.assertIn("--work-tree", command)

    def test_the_suite_runs_on_the_runner(self):
        # The vendored copy is only honest if something executes it where it is vendored.
        self.assertIn("python3 scripts/pr-verify/tests/test_verify_pr.py", self.source)


if __name__ == "__main__":
    unittest.main(argv=[sys.argv[0], "-v"])
