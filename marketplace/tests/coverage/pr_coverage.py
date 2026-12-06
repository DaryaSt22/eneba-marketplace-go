"""Publish line coverage for the executable additions in a GitHub pull request."""

import json
import os
import re
import subprocess
import sys
from collections import Counter
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from xml.etree import ElementTree


LABELS = {
    "covered": ("notice", "Covered", "Tests exercised this line and its measured branches."),
    "partial": ("warning", "Partially covered", "Tests reached this line but missed a branch."),
    "uncovered": ("failure", "Uncovered", "Tests did not exercise this line."),
}
HUNK = re.compile(rb"^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@")
BRANCH_COUNTS = re.compile(r"\((\d+)/(\d+)\)$")
CHECK_NAME = "Coverage on changed lines"


def read_lines(report, prefix):
    """Read executable lines and branch deficits from a Cobertura file."""
    files = {}
    for source in ElementTree.parse(report).findall(".//class"):
        path = prefix + source.attrib["filename"]
        lines = files.setdefault(path, {})
        for line in source.findall("./lines/line"):
            number = int(line.attrib["number"])
            hits = int(line.attrib["hits"])
            measured = line.attrib.get("condition-coverage")
            covered, total = (
                map(int, BRANCH_COUNTS.search(measured).groups()) if measured else (0, 0)
            )
            previous_hits, previous_deficit = lines.get(number, (0, False))
            lines[number] = (max(hits, previous_hits), previous_deficit or covered < total)
    if not any(files.values()):
        raise ValueError(f"No executable lines in {report.name}")
    return files


def read_coverage(report):
    """Join the Go and TypeScript line and branch reports under repository paths."""
    go = read_lines(report / "go.cobertura.xml", "marketplace/server/")
    web = read_lines(report / "web/cobertura-coverage.xml", "marketplace/web/")
    branches = json.loads((report / "go-branches.json").read_text(encoding="utf-8"))
    if not branches["branches"] or len(branches["branches"]) != branches["total"]:
        raise ValueError("Incomplete Go branch report")
    for branch in branches["branches"]:
        file = "marketplace/server/" + branch["file"]
        number = branch["line"]
        # Implicit exits can be anchored to a brace that has no executable line.
        lines = go[file]
        if number in lines and branch["hits"] == 0:
            hits, _ = lines[number]
            lines[number] = (hits, True)
    return go | web


def git(*args):
    """Read Git data in the checkout without a pager or external diff drivers."""
    return subprocess.check_output(["git", "--no-pager", *args])


def added_lines(base, head, coverage):
    """Yield the right-side executable lines changed since the PR merge base."""
    common = git("merge-base", base, head).strip().decode("ascii")
    entries = iter(git(
        "diff", "--raw", "-z", "--no-abbrev", "--find-renames",
        "--diff-filter=AMRT", common, head, "--",
    ).decode("utf-8", "surrogateescape").split("\0"))
    for entry in entries:
        if not entry:
            continue
        _, _, original, current, status = entry.split()
        path = next(entries)
        if status.startswith("R"):
            path = next(entries)
        if path not in coverage or original == current:
            continue
        lines = coverage[path]
        if status == "A":
            yield from ((path, number, value) for number, value in sorted(lines.items()))
            continue
        patch = git("diff", "--no-ext-diff", "--no-textconv", "--unified=0", original, current)
        for line in patch.splitlines():
            match = HUNK.match(line)
            if match:
                start, size = match.groups()
                start, size = int(start), int(size or 1)
                for number in range(start, start + size):
                    if number in lines:
                        yield path, number, lines[number]


def annotations_for(changed):
    """Group adjacent lines with the same coverage state in a single annotation."""
    annotations, counts = [], Counter()
    for path, number, (hits, branch_deficit) in sorted(changed):
        state = "uncovered" if not hits else "partial" if branch_deficit else "covered"
        counts[state] += 1
        level, title, description = LABELS[state]
        if annotations:
            previous = annotations[-1]
            if previous["path"] == path and previous["end_line"] + 1 == number and previous["title"] == title:
                previous["end_line"] = number
                continue
        annotations.append({
            "path": path, "start_line": number, "end_line": number,
            "annotation_level": level, "title": title, "message": description,
        })
    return annotations, counts


def make_summary(counts, overall, artifact):
    """Describe the changed lines alongside the four repository coverage metrics."""
    total = sum(counts.values())
    if total:
        covered = counts["covered"]
        summary = (
            f"Fully covered **{covered} of {total}** changed executable lines "
            f"(**{covered / total:.1%}**).\n\n"
            f"Partially covered: **{counts['partial']}**. "
            f"Uncovered: **{counts['uncovered']}**."
        )
    else:
        summary = "This pull request has no changed executable Go or TypeScript lines."
    if artifact:
        summary += f"\n\n[Download the full HTML coverage report]({artifact})."
    return summary + "\n\n" + overall


def github_request(method, path, body):
    """Submit JSON using the GitHub App token scoped to this job."""
    endpoint = f"{os.environ['GITHUB_API_URL']}/repos/{os.environ['GITHUB_REPOSITORY']}/check-runs"
    request = Request(endpoint + path, json.dumps(body).encode("utf-8"), method=method)
    request.add_header("Authorization", "Bearer " + os.environ["GITHUB_TOKEN"])
    request.add_header("Accept", "application/vnd.github+json")
    request.add_header("Content-Type", "application/json")
    request.add_header("X-GitHub-Api-Version", "2022-11-28")
    try:
        with urlopen(request, timeout=30) as response:
            return json.load(response)
    except HTTPError as error:
        raise RuntimeError(f"GitHub Checks API {method} returned HTTP {error.code}") from error


def publish(head, counts, annotations, summary, request=github_request):
    """Publish on the PR head and send annotation batches within GitHub's limit."""
    output = {"title": CHECK_NAME, "summary": summary}
    check = request("POST", "", {
        "name": CHECK_NAME, "head_sha": head, "status": "in_progress",
        "details_url": os.environ["COVERAGE_RUN_URL"], "output": output,
    })
    path = f"/{check['id']}"
    for start in range(0, len(annotations), 50):
        request("PATCH", path, {"output": {**output, "annotations": annotations[start:start + 50]}})
    conclusion = "success" if counts["covered"] and not (counts["partial"] or counts["uncovered"]) else "neutral"
    request("PATCH", path, {"status": "completed", "conclusion": conclusion, "output": output})
    return check["id"]


def main(report):
    event = json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_text(encoding="utf-8"))
    base = event["pull_request"]["base"]["sha"]
    head = event["pull_request"]["head"]["sha"]
    if git("rev-parse", "HEAD").strip().decode("ascii") != head:
        raise ValueError("Coverage checkout differs from the pull request head")
    overall = (report / "summary.md").read_text(encoding="utf-8")
    coverage = read_coverage(report)
    annotations, counts = annotations_for(added_lines(base, head, coverage))
    summary = make_summary(counts, overall, os.environ.get("COVERAGE_ARTIFACT_URL"))
    check = publish(head, counts, annotations, summary)
    print(f"Published {len(annotations)} annotations for {sum(counts.values())} changed lines in check {check}.")


if __name__ == "__main__":
    main(Path(sys.argv[1]))
