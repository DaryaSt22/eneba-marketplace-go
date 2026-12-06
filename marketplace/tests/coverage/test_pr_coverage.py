"""Exercise PR coverage with real Git diffs and narrow report fixtures."""

import json
import os
import subprocess
import tempfile
import unittest
from contextlib import chdir
from pathlib import Path
from unittest.mock import patch

from pr_coverage import added_lines, annotations_for, make_summary, publish, read_coverage


def git(*args):
    return subprocess.check_output(["git", *args], stderr=subprocess.PIPE).decode().strip()


def write(path, content):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(content, encoding="utf-8", newline="\n")


def commit():
    git("add", ".")
    git("-c", "user.name=Coverage Test", "-c", "user.email=coverage@example.test", "commit", "-m", "fixture")
    return git("rev-parse", "HEAD")


class DiffTests(unittest.TestCase):
    def test_merge_base_renames_additions_and_deletions(self):
        before = "marketplace/server/old name.go"
        after = "marketplace/server/new name.go"
        new = "marketplace/web/src/new.ts"
        deleted = "marketplace/web/src/deleted.ts"
        with tempfile.TemporaryDirectory() as root, chdir(root):
            git("init", "--initial-branch=main")
            # Leave enough context for Git to detect the rename, including a space.
            source = [f"// marker {line}" for line in range(1, 21)]
            write(before, "\n".join(source) + "\n")
            write(deleted, "const deleted = 0;\n")
            original = commit()
            git("switch", "-c", "review")
            git("mv", before, after)
            source[4] = "func changed() {}"
            source[5] = "// changed non-executable comment"
            write(after, "\n".join(source) + "\n")
            write(new, "// comment\nexport const x = 1;\n")
            Path(deleted).unlink()
            head = commit()
            git("switch", "main")
            self.assertEqual(git("rev-parse", "HEAD"), original)
            write("base-only.md", "Base moved ahead\n")
            base = commit()
            coverage = {
                after: {3: (0, False), 5: (1, False), 19: (0, False)},
                new: {2: (0, False)},
                deleted: {1: (1, False)},
            }
            self.assertEqual(
                sorted(added_lines(base, head, coverage)),
                [(after, 5, (1, False)), (new, 2, (0, False))],
            )


class ReportsTests(unittest.TestCase):
    def test_reads_both_formats_and_groups_only_adjacent_equal_states(self):
        with tempfile.TemporaryDirectory() as root, chdir(root):
            write("go.cobertura.xml", """
<coverage><packages><package><classes><class filename="internal/fixture.go">
  <methods><method><lines><line number="50" hits="1"/></lines></method></methods>
  <lines><line number="3" hits="2"/><line number="4" hits="1"/>
    <line number="5" hits="0"/><line number="6" hits="0"/></lines>
</class></classes></package></packages></coverage>""")
            write("go-branches.json", json.dumps({
                "total": 3,
                "branches": [
                    {"file": "internal/fixture.go", "line": 4, "hits": 1},
                    {"file": "internal/fixture.go", "line": 4, "hits": 0},
                    {"file": "internal/fixture.go", "line": 8, "hits": 0},
                ],
            }))
            write("web/cobertura-coverage.xml", """
<coverage><packages><package><classes><class filename="src/fixture.ts">
  <lines><line number="10" hits="2" condition-coverage="50% (1/2)"/>
    <line number="11" hits="0"/><line number="12" hits="2"/>
    <line number="14" hits="2"/></lines>
</class></classes></package></packages></coverage>""")
            coverage = read_coverage(Path("."))
        go = "marketplace/server/internal/fixture.go"
        web = "marketplace/web/src/fixture.ts"
        self.assertNotIn(50, coverage[go])
        self.assertNotIn(8, coverage[go])
        annotations, counts = annotations_for(
            (path, number, value)
            for path, lines in coverage.items()
            for number, value in lines.items()
        )
        self.assertEqual(dict(counts), {"covered": 3, "partial": 2, "uncovered": 3})
        self.assertEqual(
            [(row["path"], row["start_line"], row["end_line"], row["annotation_level"]) for row in annotations],
            [
                (go, 3, 3, "notice"), (go, 4, 4, "warning"), (go, 5, 6, "failure"),
                (web, 10, 10, "warning"), (web, 11, 11, "failure"),
                (web, 12, 12, "notice"), (web, 14, 14, "notice"),
            ],
        )
        summary = make_summary(counts, "All four metrics", "https://example.test/coverage")
        self.assertIn("**3 of 8**", summary)
        self.assertIn("**37.5%**", summary)
        self.assertIn("All four metrics", summary)
        self.assertIn("https://example.test/coverage", summary)

    def test_empty_diff_has_a_summary(self):
        summary = make_summary({}, "Overall coverage", None)
        self.assertIn("no changed executable", summary)
        self.assertIn("Overall coverage", summary)


class PublishTests(unittest.TestCase):
    @patch.dict(os.environ, {"COVERAGE_RUN_URL": "https://example.test/run"})
    def test_sends_batches_to_a_check_on_the_exact_head(self):
        calls = []

        def request(method, path, body):
            calls.append((method, path, body))
            return {"id": 321}

        annotations = [{"start_line": number} for number in range(1, 102)]
        check = publish("a" * 40, {"covered": 100, "partial": 1, "uncovered": 0}, annotations, "summary", request)
        self.assertEqual(check, 321)
        method, path, body = calls[0]
        self.assertEqual((method, path, body["head_sha"], body["status"]), ("POST", "", "a" * 40, "in_progress"))
        batches = [body["output"]["annotations"] for _, _, body in calls[1:-1]]
        self.assertEqual([len(batch) for batch in batches], [50, 50, 1])
        self.assertEqual([row for batch in batches for row in batch], annotations)
        self.assertEqual([path for _, path, _ in calls[1:]], ["/321"] * 4)
        self.assertEqual(calls[-1][2]["status"], "completed")
        self.assertEqual(calls[-1][2]["conclusion"], "neutral")
