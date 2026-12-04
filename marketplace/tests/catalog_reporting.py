"""Write Allure test results and sanitized diagnostics for the catalog suite."""

import json
import time
import traceback
import unittest
from contextlib import contextmanager
from contextvars import ContextVar
from pathlib import Path
from uuid import uuid4


_active_case = ContextVar("catalog_report_case", default=None)
_status_priority = {"passed": 0, "skipped": 1, "failed": 2, "broken": 3}


def catalog_behavior(feature: str, story: str):
    """Assign the product feature and story labels to a catalog scenario."""
    def label(test):
        """Store the declared behavior for the report runner to read."""
        test.catalog_behavior = (feature, story)
        return test

    return label


@contextmanager
def catalog_step(name: str, route: str | None = None):
    """Time a business operation and yield a place for its sanitized HTTP exchange."""
    case = _active_case.get()
    if case is None:
        yield None
        return

    step = {"name": name, "start": time.time_ns() // 1_000_000, "status": "passed"}
    case.result["steps"].append(step)
    exchange = None
    if route is not None:
        exchange = {
            "test": case.result["fullName"],
            "step": name,
            "request": {"method": "GET", "path": route},
            "response": None,
        }

    # Keep the original error for unittest and store only its safe description.
    try:
        yield exchange
    except Exception as error:
        step["status"] = _exception_status(type(error))
        step["statusDetails"] = _exception_details(type(error), error.__traceback__)
        raise
    finally:
        step["stop"] = time.time_ns() // 1_000_000
        if exchange is not None:
            case.exchanges.append((step, exchange))
            case.http_log.write(json.dumps(exchange) + "\n")
            case.http_log.flush()


def _exception_status(error_type: type[BaseException]) -> str:
    """Classify an assertion, skip, or unexpected exception for Allure."""
    if issubclass(error_type, AssertionError):
        return "failed"
    if issubclass(error_type, unittest.SkipTest):
        return "skipped"
    return "broken"


def _exception_details(error_type, frames) -> dict:
    """Include the exception type and source locations without publishing raw values."""
    trace = [
        f"{Path(frame.f_code.co_filename).name}:{line} in {frame.f_code.co_name}"
        for frame, line in traceback.walk_tb(frames)
    ]
    return {"message": error_type.__name__, "trace": "\n".join(trace)}


class _CatalogCase:
    """Hold an active Allure result and the HTTP exchanges for its operations."""

    def __init__(self, test, http_log):
        """Start a test or synthetic fixture result and apply its behavior labels."""
        test_method = getattr(test, "_testMethodName", None)
        method = getattr(test, test_method, None) if test_method else None
        feature, story = getattr(method, "catalog_behavior", ("Catalog", "Catalog fixture"))
        name = test_method.removeprefix("test_").replace("_", " ").capitalize() if test_method else test.id()
        self.result = {
            "uuid": str(uuid4()),
            "name": name,
            "fullName": test.id(),
            "start": time.time_ns() // 1_000_000,
            "status": "passed",
            "steps": [],
            "labels": [
                {"name": "epic", "value": "Marketplace"},
                {"name": "feature", "value": feature},
                {"name": "story", "value": story},
                {"name": "tag", "value": "integration"},
            ],
        }
        self.exchanges = []
        self.http_log = http_log

    def finish(self, results: Path) -> None:
        """Place failure attachments and write the finished Allure result."""
        if self.result["status"] in {"failed", "broken"}:
            failed_steps = [
                (step, exchange)
                for step, exchange in self.exchanges
                if step["status"] in {"failed", "broken"}
            ]
            if failed_steps:
                for step, exchange in failed_steps:
                    self._attach(results, step, [exchange])
            elif self.exchanges:
                self._attach(results, self.result, [exchange for _, exchange in self.exchanges])

        self.result.update(stage="finished", stop=time.time_ns() // 1_000_000)
        (results / f"{self.result['uuid']}-result.json").write_text(
            json.dumps(self.result), encoding="utf-8"
        )

    @staticmethod
    def _attach(results: Path, target: dict, exchanges: list[dict]) -> None:
        """Link the relevant sanitized HTTP exchanges from one failed result or step."""
        source = f"{uuid4()}-attachment.json"
        (results / source).write_text(json.dumps(exchanges, indent=2), encoding="utf-8")
        target["attachments"] = [
            {"name": "Catalog HTTP request and response", "type": "application/json", "source": source}
        ]


class CatalogReportResult(unittest.TextTestResult):
    """Mirror unittest's lifecycle in Allure while retaining its normal console output."""

    def __init__(self, stream, descriptions, verbosity, *, results: Path, http_log):
        """Point the result adapter at the run's Allure directory and open HTTP log."""
        super().__init__(stream, descriptions, verbosity)
        self.results = results
        self.http_log = http_log

    def startTest(self, test) -> None:
        """Open a result before setup so its operations can appear as steps."""
        super().startTest(test)
        self._case_token = _active_case.set(_CatalogCase(test, self.http_log))

    def stopTest(self, test) -> None:
        """Write the result after teardown and release the active step scope."""
        case = _active_case.get()
        _active_case.reset(self._case_token)
        super().stopTest(test)
        case.finish(self.results)

    def addFailure(self, test, err) -> None:
        """Record an assertion failure after unittest has captured its details."""
        super().addFailure(test, err)
        self._outcome(test, "failed", _exception_details(err[0], err[2]))

    def addError(self, test, err) -> None:
        """Record an unexpected error, including failures from shared fixtures."""
        super().addError(test, err)
        self._outcome(test, "broken", _exception_details(err[0], err[2]))

    def addSkip(self, test, reason) -> None:
        """Record a skipped test or fixture without copying its free-form reason."""
        super().addSkip(test, reason)
        self._outcome(test, "skipped", {"message": "Skipped by unittest"})

    def addExpectedFailure(self, test, err) -> None:
        """Record an expected failure as skipped, matching its successful exit status."""
        super().addExpectedFailure(test, err)
        self._outcome(test, "skipped", {"message": "Expected failure"})

    def addUnexpectedSuccess(self, test) -> None:
        """Record an unexpected success as failed, matching its unsuccessful exit status."""
        super().addUnexpectedSuccess(test)
        self._outcome(test, "failed", {"message": "Unexpected success"})

    def addSubTest(self, test, subtest, err) -> None:
        """Fold a failing subtest into its parent test's result."""
        super().addSubTest(test, subtest, err)
        if err is not None:
            status = "failed" if issubclass(err[0], test.failureException) else "broken"
            self._outcome(test, status, _exception_details(err[0], err[2]))

    def _outcome(self, test, status: str, details: dict) -> None:
        """Update the active result or write a standalone shared fixture result."""
        active_case = _active_case.get()
        case = active_case or _CatalogCase(test, self.http_log)
        if _status_priority[status] > _status_priority[case.result["status"]]:
            case.result.update(status=status, statusDetails=details)
        if active_case is None:
            case.finish(self.results)
