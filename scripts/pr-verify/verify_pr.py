#!/usr/bin/env python3
"""Spec-conformance gate for a pull request.

Reads a pull request, resolves its closing issue, extracts the acceptance criteria
the issue published, extracts the coverage claims the pull request makes, and decides
whether the evidence is complete enough to approve.

It never approves, never merges, and never pushes. The only host write it can perform
is a pull-request comment, and only when --comment is passed explicitly.

The gate is evidence-complete, not deficit-complete: a criterion with no evidence is
UNVERIFIABLE, never MET. Absence of findings is not a pass.

Exit codes:
  0  approved-eligible: every criterion MET with evidence, trace ok, CI green
  1  escalate: at least one criterion UNVERIFIABLE, or CI absent/unknown
  2  usage or unreadable input
  3  blocked: trace missing, CI red, or at least one criterion UNMET
  4  external dependency unavailable (gh or git failed)

Exit code 1 is not an approval and not a rejection. It means a human decides.

Schema: pr-verify/v1
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

SCHEMA = "pr-verify/v1"

EXIT_ELIGIBLE = 0
EXIT_ESCALATE = 1
EXIT_USAGE = 2
EXIT_BLOCKED = 3
EXIT_UNAVAILABLE = 4

# A criterion is only MET when its evidence is checkable. Anything a machine cannot
# check is escalated instead of assumed.
CRITERION_PATTERNS = [
    re.compile(r"^\s*[-*]\s+\*\*(?P<id>[A-Z]{1,3}\d{1,3})\*\*\s+(?P<text>.*)$"),
    re.compile(r"^\s*[-*]\s+\*\*\[(?P<id>[A-Z]{1,3}\d{1,3})\]\*\*\s+(?P<text>.*)$"),
]
CHECKBOX_PATTERN = re.compile(r"^\s*[-*]\s+\[[ xX]\]\s+(?P<text>.+)$")
# A checkbox whose first word is already a label (`- [ ] S1 ...`) is the same convention as a
# bold marker: the label is the id and the rest is the criterion. Without this the label stays
# inside the text, and no claim could ever quote the criterion unless it repeated the label,
# which is exactly what an identifier exists to avoid.
CHECKBOX_LABEL_PATTERN = re.compile(r"^(?P<id>[A-Z]{1,3}\d{1,3})\b\s+(?P<rest>\S.*)$")
CLOSING_PATTERN = re.compile(r"(?:Closes|Fixes|Resolves)\s+#(\d+)", re.IGNORECASE)
COVERAGE_HEADER_PATTERN = re.compile(
    r"(?:spec|specification)\s+coverage(?:\s+from\s+#(\d+))?", re.IGNORECASE
)
CLAIM_PATTERN = re.compile(r"^\s*[-*]\s+(?P<id>[A-Z]{1,3}\d{1,3})\b\s*(?P<text>.*)$")
BACKTICK_PATTERN = re.compile(r"`([^`]+)`")
QUOTED_PATTERN = re.compile(r'"([^"]{8,200})"')
FILE_TOKEN_PATTERN = re.compile(r"`([A-Za-z0-9_./-]+\.[A-Za-z0-9]{1,6})`")
SUITE_PATTERN = re.compile(
    r"\b(?:vitest|jest|pytest|phpunit|go\s+test|cargo\s+test|npm\s+test|pnpm\s+test"
    r"|pnpm\s+check|yarn\s+test|make\b|lint|tsc\b|-m\s+unittest|bats)\b",
    re.IGNORECASE,
)
FENCE_PATTERN = re.compile(r"^```(?P<lang>[A-Za-z0-9_-]*)\s*$")
TEST_PATH_PATTERN = re.compile(
    r"(?:^|/)(?:tests?|__tests__|specs?)(?:/|$)|[._](?:test|spec)\.[A-Za-z0-9]+$"
)
ADR_CITATION_PATTERN = re.compile(r"\bADR\s*#?(\d{1,4})\b", re.IGNORECASE)

ACCEPTANCE_HEADING = re.compile(
    r"^#{1,6}\s*(?:scope\s+and\s+)?(?:acceptance|scope\b|criteria)", re.IGNORECASE
)
VERIFICATION_HEADING = re.compile(r"^#{1,6}\s*verification", re.IGNORECASE)


def run(argv: list[str], cwd: str | None = None) -> tuple[int, str]:
    try:
        done = subprocess.run(
            argv, cwd=cwd, capture_output=True, text=True, check=False
        )
    except FileNotFoundError:
        return 127, f"{argv[0]}: not found"
    return done.returncode, (done.stdout if done.returncode == 0 else done.stderr)


def gh_json(path: str) -> dict | list:
    code, out = run(["gh", "api", path])
    if code != 0:
        raise RuntimeError(f"gh api {path} failed: {out.strip()}")
    return json.loads(out)


def section(lines: list[str], heading: re.Pattern) -> list[str]:
    """Return the body lines of the first section whose heading matches."""
    for index, line in enumerate(lines):
        if heading.match(line):
            level = len(line) - len(line.lstrip("#"))
            body: list[str] = []
            in_fence = False
            for follow in lines[index + 1 :]:
                trimmed = follow.strip()
                if trimmed.startswith("```"):
                    in_fence = not in_fence
                    body.append(follow)
                    continue
                if not in_fence and trimmed.startswith("#"):
                    depth = len(trimmed) - len(trimmed.lstrip("#"))
                    if depth <= level:
                        break
                body.append(follow)
            return body
    return []


def blocks(lines: list[str]) -> list[tuple[str, list[str]]]:
    """Split fenced code blocks into (language, lines)."""
    out: list[tuple[str, list[str]]] = []
    current: list[str] | None = None
    lang = ""
    for line in lines:
        match = FENCE_PATTERN.match(line)
        if current is None and match:
            current, lang = [], match.group("lang")
            continue
        if current is not None and FENCE_PATTERN.match(line):
            out.append((lang, current))
            current = None
            continue
        if current is not None:
            current.append(line)
    return out


def plans_from(blocks_list: list[tuple[str, list[str]]]) -> list[dict]:
    """One plan per shell block, run as a whole so directory and variable state survive.

    A block that invokes a test or check tool counts as a suite, which is the only kind
    of evidence that can satisfy a criterion. A block that only demonstrates behaviour
    is a demo: it is reported for a human and never counted as a pass.
    """
    plans: list[dict] = []
    for lang, body in blocks_list:
        if lang.lower() not in {"sh", "bash", "shell", "console", "zsh"}:
            continue
        executable = [
            line.rstrip() for line in body if line.strip() and not line.strip().startswith("#")
        ]
        if not executable:
            continue
        text = "\n".join(executable)
        plans.append(
            {
                "text": text,
                "kind": "suite" if SUITE_PATTERN.search(text) else "demo",
            }
        )
    return plans


OBSERVABLE_ANCHOR = re.compile(
    r"`|/|\.[a-z]{2,4}\b|\b(?:test|lint|build|vitest|pytest|pnpm|npm|node|gh|git|commit)\b"
)

BOILERPLATE_PATTERNS = [
    re.compile(r"\bscope\s+is\s+covered\b", re.I),
    re.compile(r"\banswers?\s+the\s+\d+\s+questions?\b", re.I),
    re.compile(r"\bhuman[\s-]*OK\b", re.I),
    re.compile(r"\bPR\s+merged\b", re.I),
    re.compile(r"\bCI\s+green\b", re.I),
    re.compile(r"\btests?\s+green\b", re.I),
    re.compile(r"\bupdated?\s+only\s+if\b", re.I),
    re.compile(r"\bif\s+applicable\b", re.I),
    re.compile(r"\bDone\s*[:=]", re.I),
]

JOIN_MIN_CHARS = 40


def text_handle(text: str) -> str:
    """Six hex characters derived from the text, stable across reordering."""
    return hashlib.sha256(normalise_title(text).lower().encode("utf-8")).hexdigest()[:6]


def is_boilerplate(text: str) -> bool:
    """A process reminder is not an acceptance criterion.

    It names no file, no command and no quoted code, and it only restates how a change
    is handled: "scope is covered", "tests green", "merged with a human OK". Nothing a
    machine can confirm or refute, so reporting it as a failed criterion blames the
    pull request for a gap in the issue.
    """
    if OBSERVABLE_ANCHOR.search(text):
        return False
    return any(pattern.search(text) for pattern in BOILERPLATE_PATTERNS)


ACCEPTANCE_HEADINGS = [
    re.compile(r"^#{1,6}\s*(?:scope\s+and\s+)?acceptance\b", re.I),
    re.compile(r"^#{1,6}\s*(?:acceptance\s+)?criteria\b", re.I),
]


def acceptance_lines(issue_lines: list[str]) -> list[str]:
    """The acceptance section that actually holds criteria.

    A bare `## Scope` heading used to win over a later `## Acceptance`, because one
    pattern matched both words and the first heading took the section. An issue with a
    prose scope and a checkbox list further down then produced no criteria at all, and
    the gate reported a gap in the pull request instead of a gap in the issue.

    Try the explicit headings first, and keep the broad pattern as a fallback so an
    issue that keeps its criteria under a plain scope heading still reads.
    """
    for heading in ACCEPTANCE_HEADINGS:
        found = section(issue_lines, heading)
        if criteria_from(found):
            return found
    return section(issue_lines, ACCEPTANCE_HEADING)


def claim_evidence_text(claim: dict) -> str:
    """A claim without the criterion it quotes.

    A claim joins a criterion it does not cite by identifier when it quotes the criterion
    text. That criterion often names paths of its own, and quoting the specification is not
    citing evidence: left in, the spec would prove itself. The quote is subtracted before
    any evidence is read out of the claim.
    """
    text = claim.get("text") or ""
    quoted = claim.get("quoted_criterion")
    if quoted:
        text = text.replace(quoted, " ")
    return text


def claim_for_text(criterion_text: str, claims: list[dict], taken: set[str]) -> dict | None:
    """Link a claim that quotes the criterion, when it cites no identifier.

    Only an exact containment of the criterion text qualifies, and only when that text
    is long enough to be distinctive. A short generic phrase never joins, because it
    would match anything.
    """
    needle = normalise_title(criterion_text).lower()
    if len(needle) < JOIN_MIN_CHARS:
        return None
    for claim in claims:
        if claim["id"] in taken:
            continue
        if needle in normalise_title(claim["text"]).lower():
            claim["quoted_criterion"] = criterion_text
            return claim
    return None


def criteria_from(lines: list[str]) -> list[dict]:
    """Extract criteria, either bold-marker bullets or checkboxes."""
    found: list[dict] = []
    active: dict | None = None
    for line in lines:
        match = None
        for pattern in CRITERION_PATTERNS:
            match = pattern.match(line)
            if match:
                break
        if match:
            active = {"id": match.group("id"), "text": match.group("text").strip()}
            found.append(active)
            continue
        box = CHECKBOX_PATTERN.match(line)
        if box:
            label = CHECKBOX_LABEL_PATTERN.match(box.group("text").strip())
            if label:
                active = {
                    "id": label.group("id"),
                    "text": label.group("rest").strip(),
                    "convention": "checkbox",
                }
            else:
                active = {
                    "id": "",
                    "text": box.group("text").strip(),
                    "convention": "checkbox",
                }
            found.append(active)
            continue
        if active is not None:
            stripped = line.strip()
            if not stripped or stripped.startswith("#"):
                active = None
            elif line.startswith((" ", "\t")) or not stripped.startswith(("-", "*")):
                active["text"] = f"{active['text']} {stripped}".strip()
    for criterion in found:
        if criterion.get("convention") == "checkbox" and not criterion["id"]:
            # A positional id renumbers every later criterion when the issue is edited,
            # so a claim could never cite one safely. The handle comes from the text.
            criterion["id"] = "CB" + text_handle(criterion["text"])
        criterion["boilerplate"] = is_boilerplate(criterion["text"])
    return found


def named_files(*texts: str) -> list[str]:
    """Files a claim or criterion points at, so documentation criteria stay checkable."""
    found: set[str] = set()
    for text in texts:
        for token in FILE_TOKEN_PATTERN.findall(text or ""):
            if "/" in token or token.rsplit(".", 1)[-1].lower() in {"md", "txt"}:
                found.add(token)
    return sorted(found)


def normalise_title(text: str) -> str:
    """Collapse whitespace so a quoted title matches the registered one."""
    return re.sub(r"\s+", " ", (text or "").replace('\\"', '"').replace("\\'", "'")).strip()


def registered_tests(source: str) -> set[str]:
    """Titles a test file registers through `it(...)` or `test(...)`.

    `describe(...)` is excluded: a suite is a container, not a test. A commented-out
    call registers nothing, because a title nobody runs is not evidence.
    """
    found: set[str] = set()
    for quote in ('"', "'", "`"):
        pattern = re.compile(
            r"(?<![\w$.])(?:it|test)(?:\.(?:each|skip|only|todo|concurrent|fails|runIf))*"
            r"\s*\(\s*" + re.escape(quote) + r"((?:[^" + re.escape(quote) + r"\\]|\\.)*)"
            + re.escape(quote)
        )
        for match in pattern.finditer(source):
            if commented_out(source, match.start()):
                continue
            found.add(normalise_title(match.group(1)))
    return found


def commented_out(source: str, position: int) -> bool:
    """True when the code at `position` sits inside a line or block comment."""
    prefix = source[source.rfind("\n", 0, position) + 1 : position]
    if "//" in prefix or prefix.lstrip().startswith(("#", "*")):
        return True
    opened = source.rfind("/*", 0, position)
    return opened != -1 and source.rfind("*/", 0, position) < opened


def file_text(repo: str, path: str, ref: str, work_tree: str | None) -> str | None:
    """File contents at the pull request head, from the checked-out tree when given."""
    if work_tree:
        candidate = Path(work_tree).expanduser().resolve() / path
        if candidate.is_file():
            try:
                return candidate.read_text(errors="replace")
            except OSError:
                pass
    code, out = run(
        [
            "gh", "api", f"repos/{repo}/contents/{path}?ref={ref}",
            "-H", "Accept: application/vnd.github.raw",
        ]
    )
    return out if code == 0 else None


def name_candidates(claim_text: str, names: list[str]) -> list[str]:
    """Titles a claim may be citing: quoted phrases plus backticked non-path tokens."""
    found = {name.strip() for name in names if name.strip()}
    for token in BACKTICK_PATTERN.findall(claim_text or ""):
        token = token.strip()
        if "/" in token or len(token) < 8:
            continue
        found.add(token)
    return sorted(found)


def resolve_quoted_names(
    repo: str,
    ref: str,
    changed: list[str],
    candidates: list[str],
    work_tree: str | None,
    cache: dict[str, str | None],
) -> tuple[dict[str, str], list[str]]:
    """Trace a cited test title to the test file that registers it inside this diff.

    Only an exact registered title in a file the diff touches counts, so a quoted
    phrase that is not a test cannot be mistaken for one. Titles that are not titles
    at all are dropped instead of reported as missing evidence.
    """
    wanted = {name: normalise_title(name) for name in candidates if name.strip()}
    if not wanted:
        return {}, []
    files = [path for path in changed if TEST_PATH_PATTERN.search(path)][:12]
    by_title: dict[str, str] = {}
    for path in files:
        if path not in cache:
            cache[path] = file_text(repo, path, ref, work_tree)
        source = cache[path]
        if not source:
            continue
        for title in registered_tests(source):
            for name, key in wanted.items():
                if key == title:
                    by_title.setdefault(name, path)
    resolved = {name: by_title[name] for name in wanted if name in by_title}
    unresolved = [
        name
        for name in wanted
        if name not in resolved and " " in name and ":" not in name and "#" not in name
    ]
    return resolved, unresolved


def adr_paths(texts: list[str], changed: list[str]) -> list[str]:
    """ADR records a claim cites by number, mapped to the file the diff touches.

    The repository convention names them `docs/adr/NNNN-slug.md`, so a citation of
    `ADR 22` is checkable without the claim spelling out a path.
    """
    found: set[str] = set()
    for text in texts:
        for number in ADR_CITATION_PATTERN.findall(text or ""):
            pattern = re.compile(rf"(?:^|/)docs/adr/0*{int(number)}(?:-|\.|/)")
            found.update(path for path in changed if pattern.search(path))
    return sorted(found)


def claims_from(lines: list[str]) -> tuple[int | None, list[dict]]:
    """Extract the coverage claims block from a pull request body."""
    start = None
    issue = None
    for index, line in enumerate(lines):
        match = COVERAGE_HEADER_PATTERN.search(line)
        if match:
            start = index + 1
            issue = int(match.group(1)) if match.group(1) else None
            break
    if start is None:
        return None, []
    claims: list[dict] = []
    active: dict | None = None
    for line in lines[start:]:
        if line.strip().startswith("#"):
            break
        match = CLAIM_PATTERN.match(line)
        if match:
            active = {
                "id": match.group("id"),
                "text": match.group("text").strip(),
                "tests": [],
                "names": [],
            }
            claims.append(active)
            continue
        if active is None:
            if line.strip():
                break
            continue
        stripped = line.strip()
        if not stripped:
            active = None
            continue
        active["text"] = f"{active['text']} {stripped}".strip()
    for claim in claims:
        joined = claim["text"]
        claim["tests"] = sorted(
            {token for token in BACKTICK_PATTERN.findall(joined) if "/" in token}
        )
        claim["names"] = QUOTED_PATTERN.findall(joined)
    return issue, claims


# GitHub check conclusions, in one place: ci_state, filter_rollup and decide all read the same
# vocabulary. STARTUP_FAILURE is a failing conclusion, not a flavour of unknown - a check that
# exists but never started never passed.
FAILING_STATES = {"FAILURE", "TIMED_OUT", "CANCELLED", "ERROR", "ACTION_REQUIRED", "STARTUP_FAILURE"}
PASSING_STATES = {"SUCCESS", "NEUTRAL", "SKIPPED", "COMPLETED"}


def ci_state(rollup: list) -> tuple[str, list[dict]]:
    checks: list[dict] = []
    if not rollup:
        return "none", checks
    red = False
    unknown = False
    for entry in rollup:
        name = entry["name"]
        state = entry["state"]
        if state in FAILING_STATES:
            red = True
        elif state not in PASSING_STATES:
            unknown = True
        checks.append({"name": name, "state": state or "UNKNOWN"})
    if red:
        return "red", checks
    if unknown:
        return "unknown", checks
    return "green", checks


PULL_FIELDS = (
    "number,title,body,state,mergedAt,isDraft,"
    "baseRefName,headRefName,headRefOid,additions,deletions,statusCheckRollup,changedFiles"
)


def file_exists(repo: str, path: str, ref: str) -> bool:
    code, _ = run(["gh", "api", f"repos/{repo}/contents/{path}?ref={ref}"])
    return code == 0


def filter_rollup(rollup: list, ignore: tuple[str, ...] = ()) -> tuple[list, list]:
    """Split the checks that count from the ones this run excludes.

    A failing check is never dropped. Excluding this gate's own check silences a run
    that is still in progress; it cannot launder a red one.
    """
    wanted = [pattern.lower() for pattern in ignore]
    kept: list[dict] = []
    dropped: list[str] = []
    for entry in rollup:
        name = entry["name"].lower()
        named = any(pattern in name for pattern in wanted)
        if named and entry["state"] not in FAILING_STATES:
            dropped.append(entry["name"])
        else:
            kept.append(entry)
    return kept, dropped


def load(repo: str, number: int, ignore: tuple[str, ...] = ()) -> dict:
    code, out = run(["gh", "pr", "view", str(number), "--repo", repo,
                     "--json", PULL_FIELDS])
    if code != 0:
        raise RuntimeError(f"gh pr view {repo}#{number} failed: {out.strip()}")
    pull = json.loads(out)
    raw = [
        {
            "name": entry.get("name") or entry.get("context") or "check",
            "state": (
                entry.get("conclusion")
                or entry.get("state")
                or entry.get("status")
                or ""
            ).upper(),
        }
        for entry in pull.get("statusCheckRollup") or []
    ]
    rollup, ignored = filter_rollup(raw, ignore)
    changed = [
        item["filename"]
        for item in gh_json(f"repos/{repo}/pulls/{number}/files?per_page=300")
    ]
    return {"pull": pull, "body": pull.get("body") or "", "rollup": rollup,
            "ignored": ignored, "changed": changed}


def build(
    repo: str,
    number: int,
    work_tree: str | None,
    run_checks: bool,
    ignore: tuple[str, ...] = (),
) -> dict:
    loaded = load(repo, number, ignore)
    pull = loaded["pull"]
    body = loaded["body"]
    lines = body.splitlines()

    closing = CLOSING_PATTERN.search(body)
    issue_number = int(closing.group(1)) if closing else None

    report: dict = {
        "schema": SCHEMA,
        "target": {
            "repository": repo,
            "pr": number,
            "title": pull.get("title"),
            "state": pull.get("state"),
            "merged": pull.get("merged_at") is not None,
            "base_ref": pull["baseRefName"],
            "head_ref": pull["headRefName"],
            "head_sha": pull["headRefOid"],
            "draft": pull.get("isDraft"),
            "changed_paths": len(loaded["changed"]),
            "changed_lines": (pull.get("additions") or 0) + (pull.get("deletions") or 0),
        },
        "trace": {
            "status": "ok" if issue_number else "missing",
            "issue": issue_number,
            "closing_reference": closing.group(0) if closing else None,
            "branch_carries_issue": bool(
                issue_number and str(issue_number) in pull["headRefName"]
            ),
        },
        "ci": {},
        "spec": {"source": None, "criteria": [], "commands": []},
        "claims": [],
        "criteria": [],
        "decision": None,
        "blockers": [],
        "escalations": [],
    }

    state, checks = ci_state(loaded["rollup"])
    report["ci"] = {"status": state, "checks": checks, "ignored": loaded["ignored"]}

    claim_issue, claims = claims_from(lines)
    report["claims"] = claims
    if claim_issue is not None and issue_number is None:
        issue_number = claim_issue
        report["trace"]["issue"] = claim_issue
        report["trace"]["status"] = "ok"

    if issue_number:
        issue = gh_json(f"repos/{repo}/issues/{issue_number}")
        issue_lines = (issue.get("body") or "").splitlines()
        acceptance = acceptance_lines(issue_lines)
        verification = section(issue_lines, VERIFICATION_HEADING)
        verification_blocks = blocks(verification)
        report["spec"] = {
            "source": f"issue#{issue_number}",
            "title": issue.get("title"),
            "criteria": criteria_from(acceptance),
            "plans": plans_from(verification_blocks),
        }

    report["checks"] = (
        execute(report["spec"].get("plans") or [], work_tree,
                report["target"]["head_sha"])
        if run_checks
        else []
    )
    failures = [check for check in report["checks"] if check["status"] == "fail"]
    passed_suites = [
        check
        for check in report["checks"]
        if check["status"] == "pass" and check.get("kind") == "suite"
    ]

    claim_by_id = {claim["id"]: claim for claim in claims}
    matched: set[str] = set()
    text_cache: dict[str, str | None] = {}
    for criterion in report["spec"]["criteria"]:
        verdict = {
            "id": criterion["id"],
            "text": criterion["text"][:280],
            "verdict": "UNVERIFIABLE",
            "reasons": [],
            "tests": [],
        }
        claim = claim_by_id.get(criterion["id"])
        if criterion.get("boilerplate"):
            verdict["boilerplate"] = True
            verdict["reasons"].append(
                "process reminder, not a falsifiable criterion: it names no file, "
                "command or behaviour a machine could check"
            )
            report["criteria"].append(verdict)
            continue
        if claim is None:
            claim = claim_for_text(criterion["text"], claims, matched)
        if claim is None:
            verdict["reasons"].append("no coverage claim for this criterion")
            report["criteria"].append(verdict)
            continue
        matched.add(claim["id"])
        # Everything read as evidence must appear in the claim's own words. Tokens harvested
        # from the whole text would include the criterion the claim quotes, and a criterion
        # that names a path would then count as evidence of its own satisfaction.
        evidence = claim_evidence_text(claim)
        cited_tests = [token for token in claim["tests"] if token in evidence]
        verdict["tests"] = cited_tests
        named = cited_tests or named_files(evidence)
        resolved: dict[str, str] = {}
        if not cited_tests:
            resolved, unresolved = resolve_quoted_names(
                repo,
                report["target"]["head_sha"],
                loaded["changed"],
                name_candidates(evidence, claim["names"]),
                work_tree,
                text_cache,
            )
            if resolved:
                verdict["tests"] = sorted(set(resolved.values()))
                named = verdict["tests"]
                verdict["reasons"].append(
                    "cited test names are registered in this diff: "
                    + ", ".join(
                        f'"{name}" in {path}' for name, path in sorted(resolved.items())
                    )
                )
            if unresolved:
                verdict["reasons"].append(
                    "cited names with no registered test: "
                    + ", ".join(f'"{name}"' for name in unresolved)
                )
        test_evidence = bool(cited_tests or resolved)
        if not named:
            # The criterion is part of the record, not of the claim: a decision record it
            # mentions is not evidence the claim produced.
            named = adr_paths([evidence], loaded["changed"])
        if not named:
            verdict["reasons"].append(
                "claim names no file this gate can check"
            )
            report["criteria"].append(verdict)
            continue
        missing = [
            path
            for path in named
            if path not in loaded["changed"]
            and not file_exists(repo, path, report["target"]["head_sha"])
        ]
        if missing:
            verdict["verdict"] = "UNMET"
            verdict["reasons"].append(
                "named file does not exist: " + ", ".join(missing)
            )
            report["criteria"].append(verdict)
            continue
        untouched = [path for path in named if path not in loaded["changed"]]
        if untouched:
            verdict["reasons"].append(
                "named file is outside this diff: " + ", ".join(untouched)
            )
        elif not test_evidence:
            verdict["reasons"].append(
                "documentation criterion, checked by presence: " + ", ".join(named)
            )
            verdict["verdict"] = "MET"
        if run_checks and test_evidence:
            if passed_suites and not failures:
                verdict["verdict"] = "MET"
                verdict["reasons"].append(
                    f"named evidence present; {len(passed_suites)} declared suite(s) passed"
                )
            else:
                verdict["reasons"].append(
                    "no declared suite passed, so the evidence is not collected"
                )
        elif test_evidence:
            verdict["reasons"].append("declared checks were not executed")
        report["criteria"].append(verdict)

    if run_checks and failures:
        for verdict in report["criteria"]:
            if verdict["verdict"] == "MET":
                verdict["verdict"] = "UNVERIFIABLE"
                verdict["reasons"].append("a declared verification command did not pass")

    decide(report)
    return report


def execute(plans: list[dict], work_tree: str | None, expected_head: str) -> list[dict]:
    """Run the verification blocks the issue declared, in the pull request's tree."""
    results: list[dict] = []
    if not plans:
        return results

    def unusable(reason: str) -> list[dict]:
        return [
            {
                "command": plan["text"],
                "kind": plan["kind"],
                "status": "unavailable",
                "reason": reason,
            }
            for plan in plans
        ]

    if not work_tree:
        return unusable("no --work-tree supplied, so the declared block cannot run")
    tree = Path(work_tree).expanduser().resolve()
    if not tree.is_dir():
        return unusable(f"{tree} is not a directory")
    head_code, head_out = run(["git", "rev-parse", "HEAD"], cwd=str(tree))
    actual = head_out.strip() if head_code == 0 else ""
    if actual != expected_head:
        return unusable(
            f"{tree} is at {actual[:12] or 'an unresolved HEAD'}, not at the pull request "
            f"head {expected_head[:12]}; a check against another tree proves nothing "
            "about this candidate"
        )
    for plan in plans:
        if plan["kind"] != "suite":
            results.append(
                {
                    "command": plan["text"],
                    "kind": plan["kind"],
                    "status": "skipped",
                    "reason": (
                        "demonstration, not an assertion: a human reads it, the gate "
                        "never executes it"
                    ),
                }
            )
            continue
        code, out = run(["bash", "-e", "-lc", plan["text"]], cwd=str(tree))
        results.append(
            {
                "command": plan["text"],
                "kind": plan["kind"],
                "status": "pass" if code == 0 else "fail",
                "exit_code": code,
                "output_tail": "\n".join(out.strip().splitlines()[-12:]),
            }
        )
    return results


COMMENT_MARKER = "<!-- pr-verify:report -->"


def comment_body(report: dict) -> str:
    """The comment text, carrying a hidden marker so a later run can edit it."""
    if report["decision"] == "APPROVE_ELIGIBLE":
        preface = (
            "Spec conformance is complete for this candidate. This is evidence, "
            "not an approval: a human still decides.\n\n"
        )
    else:
        preface = ""
    return f"{COMMENT_MARKER}\n{preface}```\n{render(report)}\n```"


def comment_plan(existing: list[dict], marker: str) -> tuple[str, str | None]:
    """Edit the existing report comment, or write the first one.

    The list is read backwards so the newest match wins: a run that finds two report
    comments edits the last, and stops creating more.
    """
    for comment in reversed(existing):
        if marker in (comment.get("body") or ""):
            return "edit", str(comment["id"])
    return "create", None


def decide(report: dict) -> None:
    blockers = report["blockers"]
    escalations = report["escalations"]

    if report["trace"]["status"] != "ok":
        blockers.append("no closing issue in the pull request body")

    if report["ci"]["status"] == "red":
        red = [c["name"] for c in report["ci"]["checks"] if c["state"] in FAILING_STATES]
        blockers.append("CI is red: " + ", ".join(red))
    elif report["ci"]["status"] in {"none", "unknown"}:
        escalations.append(f"CI state is {report['ci']['status']}, which is not green")

    if not report["spec"]["criteria"]:
        escalations.append(
            "the closing issue publishes no machine-readable acceptance criteria"
        )
    elif not report["spec"].get("plans"):
        escalations.append(
            "the closing issue declares no verification commands, so nothing is executable"
        )
    elif not any(plan.get("kind") == "suite" for plan in report["spec"]["plans"]):
        escalations.append(
            "the closing issue declares only demonstrations, never an assertion, so "
            "nothing is executable"
        )

    falsifiable = [verdict for verdict in report["criteria"] if not verdict.get("boilerplate")]
    if report["spec"]["criteria"] and not falsifiable:
        escalations.append(
            "the issue publishes process reminders, not falsifiable criteria: "
            + "; ".join(verdict["text"] for verdict in report["criteria"])
            + " - there is nothing for a machine to verify"
        )

    for verdict in falsifiable:
        if verdict["verdict"] == "UNMET":
            blockers.append(f"{verdict['id']} is UNMET: " + "; ".join(verdict["reasons"]))
        elif verdict["verdict"] == "UNVERIFIABLE":
            escalations.append(
                f"{verdict['id']} is UNVERIFIABLE: " + "; ".join(verdict["reasons"])
            )

    if blockers:
        report["decision"] = "BLOCK"
    elif escalations:
        report["decision"] = "ESCALATE"
    else:
        report["decision"] = "APPROVE_ELIGIBLE"


def render(report: dict) -> str:
    target = report["target"]
    ignored = report["ci"].get("ignored") or []
    ci_value = report["ci"]["status"]
    if ignored:
        ci_value += f" (ignoring {', '.join(ignored)})"
    lines = [
        f"# Spec conformance: {target['repository']} PR #{target['pr']}",
        "",
        f"- title: {target['title']}",
        f"- head: {target['head_ref']} at {target['head_sha'][:12]} into {target['base_ref']}",
        f"- size: {target['changed_paths']} paths, {target['changed_lines']} changed lines",
        f"- trace: {report['trace']['status']}",
        f"- ci: {ci_value}",
        f"- spec: {report['spec']['source'] or 'none'}",
        "",
        f"## Decision: {report['decision']}",
        "",
        (
            "This report proves the named evidence exists in this diff and that the declared "
            "suites passed. It does not read the test assertions or the prose it points at."
        ),
        "",
    ]
    if report["blockers"]:
        lines.append("### Blockers")
        lines += [f"- {item}" for item in report["blockers"]]
        lines.append("")
    if report["escalations"]:
        lines.append("### Escalated to a human")
        lines += [f"- {item}" for item in report["escalations"]]
        lines.append("")
    if report["criteria"]:
        lines.append("### Criteria")
        for verdict in report["criteria"]:
            lines.append(f"- {verdict['id']} {verdict['verdict']}")
            lines.append(f"  - criterion: {verdict['text']}")
            for reason in verdict["reasons"]:
                lines.append(f"  - {reason}")
        lines.append("")
    if report["checks"]:
        lines.append("### Declared verification blocks")
        for check in report["checks"]:
            detail = check.get("reason") or f"exit {check.get('exit_code')}"
            lines.append(
                f"- {check['status']} [{check.get('kind')}] `{check['command'].splitlines()[0]}`: {detail}"
            )
        lines.append("")
    lines.append(
        "This report is evidence, not authority. It never approves, merges, or pushes."
    )
    return "\n".join(lines)


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(
        description="Spec-conformance gate for a pull request. Never approves."
    )
    parser.add_argument("--repo", required=True, help="OWNER/NAME")
    parser.add_argument("--pr", required=True, type=int)
    parser.add_argument(
        "--run-checks",
        action="store_true",
        help="execute the verification commands the closing issue declares",
    )
    parser.add_argument(
        "--work-tree",
        help="checkout of the pull request head where declared commands run",
    )
    parser.add_argument("--json", action="store_true", help="emit the verdict as JSON")
    parser.add_argument(
        "--ignore-check",
        action="append",
        default=[],
        metavar="NAME",
        help=("exclude a check run from the CI verdict (repeatable). A failing check "
              "is never excluded; use this for this gate's own check"),
    )
    parser.add_argument(
        "--report",
        help="write the markdown report to this path instead of stdout",
    )
    parser.add_argument(
        "--comment",
        action="store_true",
        help="post the report as a pull request comment (the only host write)",
    )
    args = parser.parse_args(argv)

    for binary in ("gh", "git"):
        if shutil.which(binary) is None:
            print(f"{binary} is not installed", file=sys.stderr)
            return EXIT_UNAVAILABLE

    if args.run_checks and not args.work_tree:
        print(
            "refusing --run-checks without --work-tree: an unchecked command is never a pass",
            file=sys.stderr,
        )
        return EXIT_USAGE

    try:
        report = build(
            args.repo, args.pr, args.work_tree, args.run_checks, tuple(args.ignore_check)
        )
    except RuntimeError as error:
        print(str(error), file=sys.stderr)
        return EXIT_UNAVAILABLE

    payload = json.dumps(report, indent=2) if args.json else render(report)
    if args.report:
        Path(args.report).write_text(payload + "\n", encoding="utf-8")
        print(f"wrote {args.report}")
    else:
        print(payload)

    if args.comment:
        target = report["target"]
        body = comment_body(report)
        with tempfile.NamedTemporaryFile("w", suffix=".md", delete=False) as handle:
            handle.write(body)
            path = handle.name

        code, out = run(
            ["gh", "pr", "view", str(target["pr"]), "--repo", target["repository"],
             "--json", "comments"]
        )
        if code != 0:
            print(f"cannot list comments: {out.strip()}", file=sys.stderr)
            return EXIT_UNAVAILABLE
        existing = json.loads(out).get("comments") or []
        action, comment_id = comment_plan(existing, COMMENT_MARKER)

        if action == "edit":
            code, out = run(
                ["gh", "api", "--method", "PATCH",
                 f"repos/{target['repository']}/issues/comments/{comment_id}",
                 "-F", f"body=@{path}"]
            )
        else:
            code, out = run(
                ["gh", "pr", "comment", str(target["pr"]), "--repo",
                 target["repository"], "--body-file", path]
            )
        if code != 0:
            print(f"comment failed: {out.strip()}", file=sys.stderr)
            return EXIT_UNAVAILABLE
        verb = "edited" if action == "edit" else "posted"
        print(f"{verb} the report comment on {target['repository']}#{target['pr']}")

    return {
        "APPROVE_ELIGIBLE": EXIT_ELIGIBLE,
        "ESCALATE": EXIT_ESCALATE,
        "BLOCK": EXIT_BLOCKED,
    }[report["decision"]]


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
