"""Run the PostgreSQL-backed API suites and produce CI reporting files."""

import os
import unittest
from functools import partial
from pathlib import Path

from catalog_reporting import CatalogReportResult


def main() -> int:
    """Discover the API scenarios and preserve a failing unittest exit status."""
    results = Path(os.environ["MARKETPLACE_ALLURE_RESULTS"])
    diagnostics = Path(os.environ["MARKETPLACE_TEST_DIAGNOSTICS"])
    results.mkdir(parents=True, exist_ok=True)
    diagnostics.mkdir(parents=True, exist_ok=True)
    suite = unittest.defaultTestLoader.discover(str(Path(__file__).parent), pattern="test_mvp_*.py")

    # Keep the full-run HTTP log fresh and flush each exchange as it is recorded.
    with (diagnostics / "catalog-http.jsonl").open("w", encoding="utf-8") as http_log:
        result_class = partial(CatalogReportResult, results=results, http_log=http_log)
        result = unittest.TextTestRunner(verbosity=2, resultclass=result_class).run(suite)
    if not result.wasSuccessful():
        return 1
    return 0 if result.testsRun or result.skipped else 5


if __name__ == "__main__":
    raise SystemExit(main())
