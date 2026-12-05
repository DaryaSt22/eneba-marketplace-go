"""Read native coverage blocks belonging to generated Go branch probes."""

import json
import re
import sys
from collections import defaultdict
from pathlib import Path


PROBE_BLOCK = re.compile(
    r"marketplace/internal/branchprobe/probes\.go:(\d+)\.\d+,\d+\.\d+ \d+ (\d+)"
)


def read_hits(path: Path) -> dict[int, int]:
    """Read counters for the probe package from one atomic Go profile."""
    header, *blocks = path.read_text(encoding="utf-8").splitlines()
    if header != "mode: atomic":
        raise ValueError(f"Expected an atomic profile in {path}")
    hits = defaultdict(int)
    for block in blocks:
        match = PROBE_BLOCK.fullmatch(block)
        if match:
            line, count = map(int, match.groups())
            hits[line] += count
    if not any(hits.values()):
        raise ValueError(f"No Go branch probe was exercised in {path}")
    return hits


def build_report(manifest: Path, unit: Path, integration: Path, output: Path) -> None:
    """Combine unit and API execution while retaining each original source location."""
    points = json.loads(manifest.read_text(encoding="utf-8"))
    unit_hits = read_hits(unit)
    api_hits = read_hits(integration)
    probe_lines = [point["probeLine"] for point in points]
    if not probe_lines or len(set(probe_lines)) != len(probe_lines):
        raise ValueError("Go branch manifest is empty or contains duplicate probes")
    missing = set(probe_lines) - (unit_hits.keys() & api_hits.keys())
    if missing:
        raise ValueError(f"Missing Go branch counters for {len(missing)} probe blocks")

    branches = []
    for point in points:
        line = point.pop("probeLine")
        hits = unit_hits.get(line, 0) + api_hits.get(line, 0)
        branches.append({**point, "hits": hits})
    missed = [point for point in branches if not point["hits"]]
    report = {"covered": len(branches) - len(missed), "total": len(branches), "branches": branches}
    (output / "go-branches.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")

    heading = "## Uncovered Go branches\n\n"
    if missed:
        lines = [
            f"- `{point['file']}:{point['line']}:{point['column']}` {point['outcome']}"
            for point in missed
        ]
        heading += "\n".join(lines) + "\n"
    else:
        heading += f"All {len(branches)} Go branch probes were exercised.\n"
    (output / "go-branches.md").write_text(heading, encoding="utf-8")


if __name__ == "__main__":
    build_report(*(Path(argument) for argument in sys.argv[1:]))
