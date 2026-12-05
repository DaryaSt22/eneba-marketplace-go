"""Run Go unit tests in Docker and translate their JSON events to Allure results."""

import json
import os
import subprocess
import sys
import time
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from uuid import uuid4


BEHAVIOR = {
    "account": ("Authentication", "Credentials and sessions"),
    "auth": ("Authentication", "Server sessions"),
    "httpapi": ("Checkout", "HTTP purchase contract"),
    "order": ("Checkout", "Purchase rules"),
}
STATUS = {"pass": "passed", "fail": "failed", "skip": "skipped"}


@dataclass
class GoCase:
    """Accumulate one top-level Go test and its nested subtest steps."""

    package: str
    name: str
    start: int
    stop: int | None = None
    status: str | None = None
    steps: dict[str, dict] = field(default_factory=dict)


class GoReport:
    """Convert a stream of go test JSON events into privacy-safe Allure results."""

    def __init__(self, results: Path):
        """Prepare the output directory and empty event state."""
        self.results = results
        self.results.mkdir(parents=True, exist_ok=True)
        self.cases: dict[tuple[str, str], GoCase] = {}
        self.failed_packages: set[str] = set()
        self.packages_with_tests: set[str] = set()

    def consume(self, line: str) -> None:
        """Echo useful Go output and retain lifecycle events for one JSON line."""
        try:
            event = json.loads(line)
        except json.JSONDecodeError:
            sys.stdout.write(line)
            sys.stdout.flush()
            return

        output = event.get("Output")
        if isinstance(output, str):
            sys.stdout.write(output)
            sys.stdout.flush()

        package = event.get("Package")
        action = event.get("Action")
        test = event.get("Test")
        if not isinstance(package, str) or not isinstance(action, str):
            return
        if action == "fail" and not test:
            self.failed_packages.add(package)
        if not isinstance(test, str):
            return

        top, separator, nested = test.partition("/")
        self.packages_with_tests.add(package)
        case = self.cases.setdefault(
            (package, top), GoCase(package, top, _event_time(event))
        )
        if not separator:
            if action in STATUS:
                case.status = STATUS[action]
                case.stop = _event_time(event)
            return

        step = case.steps.setdefault(
            test,
            {
                "name": nested,
                "stage": "running",
                "status": "passed",
                "start": _event_time(event),
            },
        )
        if action in STATUS:
            step.update(
                stage="finished",
                status=STATUS[action],
                stop=_event_time(event),
            )

    def finish(self, exit_code: int) -> dict[str, int]:
        """Write completed tests and synthetic compile failures, then return totals."""
        totals = {"total": 0, "passed": 0, "failed": 0, "skipped": 0, "broken": 0}
        for case in self.cases.values():
            status = case.status or "broken"
            self._write_result(
                package=case.package,
                name=case.name,
                status=status,
                start=case.start,
                stop=case.stop or _now(),
                steps=list(case.steps.values()),
                detail="Go test ended without a final event" if case.status is None else None,
            )
            totals["total"] += 1
            totals[status] += 1

        for package in sorted(self.failed_packages - self.packages_with_tests):
            self._write_result(
                package=package,
                name="Package compilation",
                status="broken",
                start=_now(),
                stop=_now(),
                detail="Go package did not compile",
            )
            totals["total"] += 1
            totals["broken"] += 1

        if exit_code and not totals["failed"] and not totals["broken"]:
            self._write_result(
                package="go-test",
                name="Go test process",
                status="broken",
                start=_now(),
                stop=_now(),
                detail="Go test process exited before reporting a test result",
            )
            totals["total"] += 1
            totals["broken"] += 1
        return totals

    def _write_result(
        self,
        *,
        package: str,
        name: str,
        status: str,
        start: int,
        stop: int,
        steps: list[dict] | None = None,
        detail: str | None = None,
    ) -> None:
        """Write one Allure result with product behavior and exactly one unit tag."""
        package_key = package.rsplit("/", 1)[-1]
        feature, story = BEHAVIOR.get(package_key, ("Server", f"{package_key} package"))
        identifier = str(uuid4())
        result = {
            "uuid": identifier,
            "name": name,
            "fullName": f"{package} > {name}",
            "stage": "finished",
            "status": status,
            "start": start,
            "stop": stop,
            "steps": steps or [],
            "labels": [
                {"name": "epic", "value": "Marketplace"},
                {"name": "feature", "value": feature},
                {"name": "story", "value": story},
                {"name": "tag", "value": "unit"},
            ],
        }
        if detail:
            result["statusDetails"] = {"message": detail}
        (self.results / f"{identifier}-result.json").write_text(
            json.dumps(result), encoding="utf-8"
        )


def _event_time(event: dict) -> int:
    """Convert a Go RFC 3339 event time to Unix milliseconds."""
    value = event.get("Time")
    if isinstance(value, str):
        try:
            return int(
                datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp() * 1000
            )
        except ValueError:
            pass
    return _now()


def _now() -> int:
    """Return the current Unix time in milliseconds."""
    return time.time_ns() // 1_000_000


def main() -> int:
    """Run the requested server image and preserve the native Go test exit status."""
    if len(sys.argv) != 2:
        print("Usage: run_go_report.py SERVER_TEST_IMAGE", file=sys.stderr)
        return 2
    results_value = os.environ.get("MARKETPLACE_ALLURE_RESULTS")
    if not results_value:
        print("MARKETPLACE_ALLURE_RESULTS is required.", file=sys.stderr)
        return 2

    report = GoReport(Path(results_value))
    docker_args = ["docker", "run", "--rm"]
    test_args = ["go", "test", "-json", "-count=1"]
    coverage_directory = os.environ.get("MARKETPLACE_COVERAGE_DIRECTORY")
    if coverage_directory:
        docker_args.extend(["--volume", f"{coverage_directory}:/run-coverage"])
        test_args.extend([
            "-covermode=atomic", "-coverpkg=./...", "-coverprofile=/run-coverage/go-unit.out",
        ])
    process = subprocess.Popen(
        [*docker_args, sys.argv[1], *test_args, "./..."],
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    assert process.stdout is not None
    for line in process.stdout:
        report.consume(line)
    exit_code = process.wait()
    totals = report.finish(exit_code)
    print(
        f"{totals['total']} tests, {totals['passed']} passed, "
        f"{totals['failed'] + totals['broken']} failed, {totals['skipped']} skipped."
    )
    return exit_code


if __name__ == "__main__":
    raise SystemExit(main())
