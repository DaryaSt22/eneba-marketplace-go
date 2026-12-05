"""Merge Go's profiles and check exact line and branch counts."""

import json
import re
import sys
from collections import defaultdict
from decimal import Decimal
from pathlib import Path
from xml.etree import ElementTree


GO_BLOCK = re.compile(r"([^\s]+\.go:\d+\.\d+,\d+\.\d+) (\d+) (\d+)")
COVERAGE_STOP_FILE = "marketplace/cmd/marketplace/coverage_stop.go:"
THRESHOLDS = Path(__file__).with_name("thresholds.json")


def merge_go(unit: Path, integration: Path, output: Path) -> None:
    """Sum matching instrumented blocks from both atomic Go profiles."""
    hits = defaultdict(int)
    for profile in (unit, integration):
        header, *blocks = profile.read_text(encoding="utf-8").splitlines()
        if header != "mode: atomic":
            raise ValueError(f"Expected an atomic profile in {profile.name}")
        has_hits = False
        for line in blocks:
            block = GO_BLOCK.fullmatch(line)
            if not block:
                raise ValueError(f"Invalid block in {profile.name}")
            location, size, count = block.groups()
            if location.startswith(COVERAGE_STOP_FILE):
                continue
            hits[location, size] += int(count)
            has_hits |= int(count) > 0
        if not has_hits:
            raise ValueError(f"No covered application code in {profile.name}")
    with output.open("w", encoding="utf-8", newline="\n") as profile:
        profile.write("mode: atomic\n")
        for (location, size), count in sorted(hits.items()):
            profile.write(f"{location} {size} {count}\n")


def check_thresholds(report: Path) -> int:
    """Write the summary even when a coverage floor is missed."""
    go = ElementTree.parse(report / "go.cobertura.xml").getroot()
    go_branches = json.loads((report / "go-branches.json").read_text(encoding="utf-8"))
    web = json.loads((report / "web" / "summary.json").read_text(encoding="utf-8"))
    counts = {
        "go.lines": (int(go.attrib["lines-covered"]), int(go.attrib["lines-valid"])),
        "go.branches": (go_branches["covered"], go_branches["total"]),
        "typescript.lines": (web["lines"]["covered"], web["lines"]["total"]),
        "typescript.branches": (web["branches"]["covered"], web["branches"]["total"]),
    }
    thresholds = json.loads(THRESHOLDS.read_text(encoding="utf-8"), parse_float=Decimal)
    if thresholds.keys() != counts.keys():
        raise ValueError("Coverage floors must be provided for all four metrics")

    summary = [
        "## Marketplace test coverage", "",
        "| Metric | Covered | Total | Coverage | Minimum | Result |",
        "| --- | ---: | ---: | ---: | ---: | --- |",
    ]
    failed = False
    for metric, (covered, total) in counts.items():
        minimum = thresholds[metric]
        if type(minimum) not in (int, Decimal) or not 0 <= minimum <= 100:
            raise ValueError(f"Invalid coverage floor for {metric}")
        if not total or not 0 <= covered <= total:
            raise ValueError(f"Invalid or missing coverage for {metric}")
        passed = covered * 100 >= minimum * total
        failed |= not passed
        percent = Decimal(covered * 100) / total
        summary.append(
            f"| {metric} | {covered} | {total} | {percent:.2f}% | {minimum}% | "
            f"{'Pass' if passed else 'Fail'} |"
        )
    summary.extend([
        "",
        "Open `go.html`, `go-branches.md` and `web/index.html` in the `coverage-report` artifact.",
    ])
    markdown = "\n".join(summary) + "\n"
    (report / "summary.md").write_text(markdown, encoding="utf-8")
    print(markdown, end="")
    return int(failed)


if __name__ == "__main__":
    command, *args = sys.argv[1:]
    if command == "merge-go":
        merge_go(*(Path(path) for path in args))
    elif command == "check":
        sys.exit(check_thresholds(Path(args[0])))
    else:
        raise ValueError(f"Unknown coverage command {command}")
