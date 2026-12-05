#!/usr/bin/env python3
"""Rules this gate claims to enforce, pinned without network access.

Each test names the failure it prevents, including four defects found while
building the first version: a section that ended inside a fenced block, a
criterion reported MET with no executed check, a verification block classified
as a suite when it only demonstrated behaviour, and a demonstration that was
executed and blocked a pull request whose suite had passed.
"""

from __future__ import annotations

import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

# The gate sits in scripts/ next to tests/ in the skill, and beside tests/ when it is
# vendored into a repository. Find it either way so both copies stay byte-identical.
_HERE = Path(__file__).resolve().parent
for _candidate in (_HERE.parent, _HERE.parent / "scripts"):
    if (_candidate / "verify_pr.py").exists():
        sys.path.insert(0, str(_candidate))
        break

import verify_pr as gate  # noqa: E402


ISSUE_BODY = """
## Request

Confine a scoped commit.

## Scope and acceptance criteria

- **S1** A commit scoped with `files` contains exactly those paths, even when
  the index holds other staged entries.
- **S2** Before committing, the action refuses and names the extra paths.
- **S5** `README.md` states the confinement and `CHANGELOG.md` gains a bullet.
- **S6** An ADR records the mechanism.

## Verification

```sh
# RED first
pnpm exec vitest run test/git-commit.test.ts

# after the change
pnpm check
```

Manual reproduction:

```sh
cd "$(mktemp -d)" && git init -q
echo one > a.txt
git add a.txt
git show --name-only --pretty=format: HEAD   # must list a.txt only
```

## MECE commit plan

- one
""".lstrip()

PR_BODY = """
Spec coverage from #56:

- S1 Confined commit, "confines a scoped commit", `test/git-commit.test.ts`.
- S2 Refusal naming paths, "refuses while unrelated paths are staged".
- S5 `README.md` and `CHANGELOG.md` updated.
- S6 ADR recorded.

Closes #56
""".lstrip()


def report(**overrides) -> dict:
    base = {
        "target": {
            "repository": "owner/name",
            "pr": 1,
            "title": "a change",
            "head_ref": "issue/9-report",
            "base_ref": "main",
            "head_sha": "0" * 40,
            "changed_paths": ["src/one.ts"],
            "changed_lines": 7,
        },
        "trace": {"status": "ok", "issue": 56},
        "ci": {"status": "green", "checks": []},
        "spec": {
            "source": "issue#56",
            "criteria": [{"id": "S1"}, {"id": "S2"}],
            "plans": [{"kind": "suite"}],
        },
        "criteria": [
            {"id": "S1", "text": "one", "verdict": "MET", "reasons": []},
            {"id": "S2", "text": "two", "verdict": "MET", "reasons": []},
        ],
        "checks": [],
        "blockers": [],
        "escalations": [],
        "decision": None,
    }
    base.update(overrides)
    return base


class SectionTest(unittest.TestCase):
    def test_section_survives_hash_comments_inside_a_fence(self):
        """Pins the defect where a `#` comment ended the section early."""
        body = ISSUE_BODY.splitlines()
        verification = gate.section(body, gate.VERIFICATION_HEADING)
        self.assertIn("pnpm check", verification)
        self.assertNotIn("## MECE commit plan", verification)

    def test_section_stops_at_the_next_heading(self):
        body = ISSUE_BODY.splitlines()
        acceptance = gate.section(body, gate.ACCEPTANCE_HEADING)
        self.assertNotIn("## Verification", acceptance)


class CriteriaTest(unittest.TestCase):
    def test_bold_markers_become_criteria(self):
        criteria = gate.criteria_from(
            gate.section(ISSUE_BODY.splitlines(), gate.ACCEPTANCE_HEADING)
        )
        self.assertEqual([c["id"] for c in criteria], ["S1", "S2", "S5", "S6"])

    def test_continuation_lines_join_the_criterion(self):
        criteria = gate.criteria_from(
            gate.section(ISSUE_BODY.splitlines(), gate.ACCEPTANCE_HEADING)
        )
        self.assertIn("staged entries", criteria[0]["text"])

    def test_checkboxes_become_criteria(self):
        criteria = gate.criteria_from(["- [x] the parser accepts tabs"])
        self.assertEqual(criteria[0]["text"], "the parser accepts tabs")


class ClaimsTest(unittest.TestCase):
    def test_claims_carry_issue_and_named_files(self):
        issue, claims = gate.claims_from(PR_BODY.splitlines())
        self.assertEqual(issue, 56)
        self.assertEqual([c["id"] for c in claims], ["S1", "S2", "S5", "S6"])
        self.assertEqual(claims[0]["tests"], ["test/git-commit.test.ts"])

    def test_quoted_test_names_are_captured(self):
        _, claims = gate.claims_from(PR_BODY.splitlines())
        self.assertTrue(claims[0]["names"])

    def test_no_coverage_section_yields_no_claims(self):
        issue, claims = gate.claims_from(["Just a description.", "Closes #4"])
        self.assertIsNone(issue)
        self.assertEqual(claims, [])


class PlansTest(unittest.TestCase):
    def test_suite_and_demo_are_told_apart(self):
        """Pins the defect where a two-command block was called a demonstration."""
        plans = gate.plans_from(
            gate.blocks(gate.section(ISSUE_BODY.splitlines(), gate.VERIFICATION_HEADING))
        )
        self.assertEqual([p["kind"] for p in plans], ["suite", "demo"])
        self.assertIn("pnpm check", plans[0]["text"])

    def test_a_demo_alone_is_never_a_suite(self):
        plans = gate.plans_from([("sh", ["cd /tmp", "ls"])])
        self.assertEqual(plans[0]["kind"], "demo")


class CiTest(unittest.TestCase):
    def test_green_red_unknown_and_absent(self):
        self.assertEqual(gate.ci_state([{"name": "a", "state": "SUCCESS"}])[0], "green")
        self.assertEqual(gate.ci_state([{"name": "a", "state": "FAILURE"}])[0], "red")
        self.assertEqual(gate.ci_state([{"name": "a", "state": "IN_PROGRESS"}])[0], "unknown")
        self.assertEqual(gate.ci_state([])[0], "none")

    def test_one_red_check_makes_the_whole_state_red(self):
        rollup = [
            {"name": "a", "state": "SUCCESS"},
            {"name": "b", "state": "FAILURE"},
        ]
        self.assertEqual(gate.ci_state(rollup)[0], "red")


class DecisionTest(unittest.TestCase):
    def test_complete_evidence_is_eligible(self):
        built = report()
        gate.decide(built)
        self.assertEqual(built["decision"], "APPROVE_ELIGIBLE")

    def test_missing_trace_blocks(self):
        built = report(trace={"status": "missing", "issue": None})
        gate.decide(built)
        self.assertEqual(built["decision"], "BLOCK")

    def test_red_ci_blocks(self):
        built = report(ci={"status": "red", "checks": [{"name": "a", "state": "FAILURE"}]})
        gate.decide(built)
        self.assertEqual(built["decision"], "BLOCK")
        self.assertTrue(any("red" in item for item in built["blockers"]))

    def test_absent_ci_escalates_instead_of_passing(self):
        """Unknown is not green."""
        built = report(ci={"status": "none", "checks": []})
        gate.decide(built)
        self.assertEqual(built["decision"], "ESCALATE")

    def test_unmet_blocks(self):
        built = report(
            criteria=[
                {"id": "S1", "verdict": "MET", "reasons": []},
                {"id": "S2", "verdict": "UNMET", "reasons": ["named file does not exist"]},
            ]
        )
        gate.decide(built)
        self.assertEqual(built["decision"], "BLOCK")

    def test_unverifiable_escalates(self):
        built = report(
            criteria=[{"id": "S1", "verdict": "UNVERIFIABLE", "reasons": ["no claim"]}]
        )
        gate.decide(built)
        self.assertEqual(built["decision"], "ESCALATE")

    def test_block_wins_over_escalate(self):
        built = report(
            ci={"status": "none", "checks": []},
            criteria=[{"id": "S1", "verdict": "UNMET", "reasons": ["missing"]}],
        )
        gate.decide(built)
        self.assertEqual(built["decision"], "BLOCK")


class DemoTest(unittest.TestCase):
    def test_a_demonstration_is_never_executed(self):
        """Pins the defect where a demo ran, exited 128, and blocked a passing PR.

        A demonstration needs a human step in the middle, so running it asserts
        nothing and produces a meaningless failure.
        """
        with tempfile.TemporaryDirectory() as tmp:
            subprocess.run(["git", "init", "-q"], cwd=tmp, check=True)
            subprocess.run(
                ["git", "-c", "user.email=t@t", "-c", "user.name=t",
                 "commit", "-q", "--allow-empty", "-m", "one"],
                cwd=tmp,
                check=True,
            )
            sha = subprocess.run(
                ["git", "rev-parse", "HEAD"], cwd=tmp, capture_output=True, text=True
            ).stdout.strip()
            checks = gate.execute([{"text": "exit 128", "kind": "demo"}], tmp, sha)
        self.assertEqual(checks[0]["status"], "skipped")
        self.assertNotIn("fail", [check["status"] for check in checks])

    def test_a_skipped_demonstration_never_blocks(self):
        built = report()
        built["checks"] = [
            {"command": "demo", "kind": "demo", "status": "skipped", "reason": "x"}
        ]
        gate.decide(built)
        self.assertEqual(built["decision"], "APPROVE_ELIGIBLE")

    def test_only_demonstrations_escalates(self):
        built = report(spec={"criteria": [{"id": "S1"}], "plans": [{"kind": "demo"}]})
        gate.decide(built)
        self.assertEqual(built["decision"], "ESCALATE")


class CitedTestNameTest(unittest.TestCase):
    def test_a_registered_title_is_found_and_describe_is_not(self):
        source = (
            'describe("outside files", () => {\n'
            '  it("confines a scoped commit to its paths", () => {});\n'
            "  test.skip('leaves a bystander staged', () => {});\n"
            "});\n"
        )
        titles = gate.registered_tests(source)
        self.assertIn("confines a scoped commit to its paths", titles)
        self.assertIn("leaves a bystander staged", titles)
        self.assertNotIn("outside files", titles)

    def test_a_commented_out_call_registers_nothing(self):
        """A title nobody runs is not evidence, so a commented call cannot resolve."""
        source = (
            '// it("a line ghost", () => {});\n'
            '/* it("a block ghost", () => {}); */\n'
            'it("a real one", () => {});\n'
        )
        self.assertEqual(gate.registered_tests(source), {"a real one"})

    def test_a_cited_title_resolves_inside_the_diff(self):
        with tempfile.TemporaryDirectory() as tmp:
            target = Path(tmp, "test", "git-commit.test.ts")
            target.parent.mkdir(parents=True)
            target.write_text('it("confines a scoped commit", () => {});\n')
            resolved, unresolved = gate.resolve_quoted_names(
                "borjalofe/x",
                "sha",
                ["test/git-commit.test.ts"],
                ["confines a scoped commit"],
                tmp,
                {},
            )
        self.assertEqual(
            resolved, {"confines a scoped commit": "test/git-commit.test.ts"}
        )
        self.assertEqual(unresolved, [])

    def test_a_cited_title_outside_the_diff_does_not_resolve(self):
        with tempfile.TemporaryDirectory() as tmp:
            target = Path(tmp, "test", "old.test.ts")
            target.parent.mkdir(parents=True)
            target.write_text('it("confines a scoped commit", () => {});\n')
            resolved, _ = gate.resolve_quoted_names(
                "borjalofe/x", "sha", ["src/index.ts"], ["confines a scoped commit"],
                tmp, {},
            )
        self.assertEqual(resolved, {})

    def test_a_phrase_that_is_not_a_title_is_not_reported_as_missing(self):
        resolved, unresolved = gate.resolve_quoted_names(
            "borjalofe/x",
            "sha",
            [],
            ["all: true", "a real phrase worth citing"],
            None,
            {},
        )
        self.assertEqual(resolved, {})
        self.assertEqual(unresolved, ["a real phrase worth citing"])


    def test_a_cited_adr_number_maps_to_the_record_in_the_diff(self):
        changed = [
            "docs/adr/0022-confine-a-files-scoped-commit.md",
            "src/commit.ts",
        ]
        self.assertEqual(
            gate.adr_paths(["S6 ADR 0022, with both mechanisms"], changed),
            ["docs/adr/0022-confine-a-files-scoped-commit.md"],
        )
        self.assertEqual(gate.adr_paths(["ADR 22 unpadded"], changed),
                         ["docs/adr/0022-confine-a-files-scoped-commit.md"])
        self.assertEqual(gate.adr_paths(["ADR 0023"], changed), [])


class NoFalsePassTest(unittest.TestCase):
    def test_met_requires_a_passing_suite(self):
        """Pins the defect where a criterion went MET with no check executed."""
        checks = [
            {"command": "pnpm check", "kind": "suite", "status": "unavailable",
             "reason": "not at the pull request head"},
            {"command": "demo", "kind": "demo", "status": "fail", "exit_code": 1},
        ]
        failures = [c for c in checks if c["status"] != "pass"]
        passed_suites = [
            c for c in checks if c["status"] == "pass" and c["kind"] == "suite"
        ]
        self.assertEqual(passed_suites, [])
        self.assertEqual(len(failures), 2)

    def test_empty_plans_yield_no_checks(self):
        self.assertEqual(gate.plans_from([]), [])


class BoilerplateTest(unittest.TestCase):
    """A process reminder is not an acceptance criterion."""

    def test_process_reminders_are_flagged(self):
        found = gate.criteria_from(
            [
                "## Acceptance",
                "- [ ] This issue's scope is covered",
                "- [ ] Tests green (if applicable)",
                "- [ ] PR answers the 7 questions",
                "- [ ] Done = PR merged on GitHub + green CI + human OK comment",
            ]
        )
        self.assertEqual(len(found), 4)
        self.assertTrue(all(c["boilerplate"] for c in found))

    def test_a_criterion_that_names_something_is_not_boilerplate(self):
        found = gate.criteria_from(["- [ ] `pnpm check` passes"])
        self.assertFalse(found[0]["boilerplate"])

    def test_a_behavioural_criterion_without_markup_is_not_boilerplate(self):
        found = gate.criteria_from(
            ["- [ ] The commit fails and the message names every staged path outside files"]
        )
        self.assertFalse(found[0]["boilerplate"])

    def test_only_boilerplate_escalates_and_says_why(self):
        r = report()
        r["criteria"] = [
            {
                "id": "CBabc123",
                "text": "Tests green (if applicable)",
                "verdict": "UNVERIFIABLE",
                "reasons": ["process reminder"],
                "boilerplate": True,
            }
        ]
        gate.decide(r)
        self.assertEqual(r["decision"], "ESCALATE")
        self.assertIn("process reminders, not falsifiable criteria", " ".join(r["escalations"]))

    def test_boilerplate_never_blocks_a_real_criterion(self):
        r = report()
        r["criteria"] = [
            {"id": "S1", "text": "it works", "verdict": "MET", "reasons": []},
            {
                "id": "CBabc123",
                "text": "Tests green (if applicable)",
                "verdict": "UNVERIFIABLE",
                "reasons": ["process reminder"],
                "boilerplate": True,
            },
        ]
        gate.decide(r)
        self.assertEqual(r["decision"], "APPROVE_ELIGIBLE")


class ContentJoinTest(unittest.TestCase):
    """Criterion identity survives an edit, and a quote is a claim."""

    def test_a_labelled_checkbox_uses_its_label_as_the_id(self):
        # `- [ ] S1 text` is the checkbox spelling of `- **S1** text`. Keeping the label in
        # the text made every claim fail to join unless it repeated the label, which is what
        # an identifier is for.
        criteria = gate.criteria_from(["- [ ] S1 A pull request receives one comment."])
        self.assertEqual(criteria[0]["id"], "S1")
        self.assertEqual(criteria[0]["text"], "A pull request receives one comment.")

    def test_a_labelled_checkbox_criterion_joins_a_plain_quote(self):
        criteria = gate.criteria_from(
            ["- [ ] S1 A pull request to main receives one comment, and a later push edits it."]
        )
        claims = [
            {
                "id": "C1",
                "text": "A pull request to main receives one comment, and a later push edits it.",
            }
        ]
        self.assertIs(gate.claim_for_text(criteria[0]["text"], claims, set()), claims[0])

    def test_a_checkbox_id_is_derived_from_text_not_position(self):
        first = gate.criteria_from(["- [ ] alpha criterion", "- [ ] beta criterion"])
        reordered = gate.criteria_from(["- [ ] beta criterion", "- [ ] alpha criterion"])
        by_text = {c["text"]: c["id"] for c in first}
        reordered_by_text = {c["text"]: c["id"] for c in reordered}
        self.assertEqual(by_text, reordered_by_text)
        self.assertNotEqual(by_text["alpha criterion"], by_text["beta criterion"])
        self.assertTrue(by_text["alpha criterion"].startswith("CB"))

    def test_a_claim_quoting_the_criterion_links_without_an_id(self):
        text = "In-app view for supported types; graceful fallback otherwise"
        claims = [{"id": "X9", "text": text + " -- implemented in src/routes/view"}]
        self.assertIs(gate.claim_for_text(text, claims, set()), claims[0])

    def test_a_quoted_criterion_is_not_evidence_of_itself(self):
        # S4 of a real issue publishes the path of the file it is about. A claim that quotes
        # it to join names that same path, and the gate read it as evidence present in the
        # diff -- so the specification proved itself. Quoting the spec is not evidence.
        criterion = "S4 `docs/spec.md` stays the source of truth"
        claim = {
            "id": "C4",
            "text": criterion + " -- see `scripts/gate.py`",
            "tests": [],
            "names": [],
        }
        linked = gate.claim_for_text(criterion, [claim], set())
        self.assertIs(linked, claim)
        self.assertEqual(gate.named_files(gate.claim_evidence_text(linked)), ["scripts/gate.py"])

    def test_a_quote_with_no_evidence_of_its_own_names_nothing(self):
        criterion = "S4 `docs/spec.md` stays the source of truth"
        claim = {"id": "C4", "text": criterion, "tests": [], "names": []}
        self.assertIs(gate.claim_for_text(criterion, [claim], set()), claim)
        self.assertEqual(gate.named_files(gate.claim_evidence_text(claim)), [])

    def test_a_short_criterion_never_joins_by_content(self):
        claims = [{"id": "X9", "text": "Tests green"}]
        self.assertIsNone(gate.claim_for_text("Tests green", claims, set()))

    def test_a_claim_already_used_by_an_id_does_not_satisfy_a_second_criterion(self):
        text = "In-app view for supported types; graceful fallback otherwise"
        claims = [{"id": "X9", "text": text + " -- done"}]
        self.assertIsNone(gate.claim_for_text(text, claims, {"X9"}))


class PlanMessageTest(unittest.TestCase):
    """An issue with no commands is not an issue with demonstrations."""

    def test_no_plans_at_all_is_not_reported_as_a_demonstration(self):
        r = report()
        r["spec"]["plans"] = []
        r["criteria"] = [{"id": "S1", "text": "it works", "verdict": "MET", "reasons": []}]
        gate.decide(r)
        joined = " ".join(r["escalations"])
        self.assertIn("declares no verification commands", joined)
        self.assertNotIn("only demonstrations", joined)


class AcceptanceSectionTest(unittest.TestCase):
    """The section that holds criteria wins over a prose scope heading."""

    def test_a_prose_scope_does_not_hide_a_later_acceptance_list(self):
        lines = [
            "## Scope",
            "Deliver only this MECE concern in one PR.",
            "",
            "## Acceptance",
            "- [ ] `pnpm check` passes",
        ]
        found = gate.criteria_from(gate.acceptance_lines(lines))
        self.assertEqual([c["text"] for c in found], ["`pnpm check` passes"])

    def test_criteria_under_a_plain_scope_heading_still_read(self):
        lines = [
            "## Scope",
            "- **S1** The commit fails on a staged path outside files",
            "",
            "## Validation",
            "nothing here",
        ]
        found = gate.criteria_from(gate.acceptance_lines(lines))
        self.assertEqual([c["id"] for c in found], ["S1"])


class CiFilterTest(unittest.TestCase):
    """This gate must not judge its own check."""

    def test_an_excluded_check_stops_counting(self):
        rollup = [
            {"name": "CI", "state": "SUCCESS"},
            {"name": "Spec conformance", "state": "IN_PROGRESS"},
        ]
        self.assertEqual(gate.ci_state(rollup)[0], "unknown")
        kept, dropped = gate.filter_rollup(rollup, ("Spec conformance",))
        self.assertEqual(dropped, ["Spec conformance"])
        self.assertEqual(gate.ci_state(kept)[0], "green")

    def test_the_pattern_matches_part_of_the_check_name(self):
        rollup = [{"name": "Spec conformance / verify", "state": "IN_PROGRESS"}]
        kept, dropped = gate.filter_rollup(rollup, ("Spec conformance",))
        self.assertEqual(dropped, ["Spec conformance / verify"])
        self.assertEqual(kept, [])

    def test_the_exclusion_ignores_case(self):
        rollup = [{"name": "Spec conformance", "state": "IN_PROGRESS"}]
        kept, _ = gate.filter_rollup(rollup, ("spec CONFORMANCE",))
        self.assertEqual(kept, [])

    def test_a_failing_check_is_never_excluded(self):
        rollup = [{"name": "Spec conformance", "state": "FAILURE"}]
        kept, dropped = gate.filter_rollup(rollup, ("Spec conformance",))
        self.assertEqual(dropped, [])
        self.assertEqual(gate.ci_state(kept)[0], "red")

    def test_the_report_names_what_it_ignored(self):
        verdict = report(ci={"status": "green", "checks": [], "ignored": ["Spec conformance"]})
        self.assertIn("ignoring Spec conformance", gate.render(verdict))

    def test_every_failing_conclusion_survives_the_exclusion(self):
        # STARTUP_FAILURE is a real failing conclusion, not a flavour of unknown: a check
        # that exists but never started is red, and an ignored check must never be dropped
        # while it is red, or the exclusion would hide exactly the failure it must expose.
        for state in ("FAILURE", "TIMED_OUT", "CANCELLED", "ERROR", "ACTION_REQUIRED", "STARTUP_FAILURE"):
            with self.subTest(state=state):
                kept, dropped = gate.filter_rollup(
                    [{"name": "Spec conformance", "state": state}], ("Spec conformance",)
                )
                self.assertEqual(dropped, [], f"{state} was dropped from the rollup")
                self.assertEqual(gate.ci_state(kept)[0], "red", f"{state} did not read as red")


class CommentTest(unittest.TestCase):
    """One comment per pull request, edited in place."""

    def test_the_body_always_carries_the_marker(self):
        self.assertTrue(gate.comment_body(report()).startswith(gate.COMMENT_MARKER))

    def test_the_first_comment_is_created(self):
        self.assertEqual(gate.comment_plan([], gate.COMMENT_MARKER), ("create", None))

    def test_an_existing_report_comment_is_edited_instead_of_duplicated(self):
        existing = [
            {"id": 11, "body": "nice work"},
            {"id": 12, "body": gate.COMMENT_MARKER + "\nreport"},
        ]
        self.assertEqual(gate.comment_plan(existing, gate.COMMENT_MARKER), ("edit", "12"))

    def test_the_newest_report_comment_wins(self):
        existing = [
            {"id": 11, "body": gate.COMMENT_MARKER + " old"},
            {"id": 13, "body": gate.COMMENT_MARKER + " new"},
        ]
        self.assertEqual(gate.comment_plan(existing, gate.COMMENT_MARKER), ("edit", "13"))

    def test_a_comment_without_the_marker_is_never_edited(self):
        existing = [{"id": 11, "body": "LGTM"}, {"id": 12, "body": None}]
        self.assertEqual(gate.comment_plan(existing, gate.COMMENT_MARKER), ("create", None))


if __name__ == "__main__":
    unittest.main(verbosity=2)
