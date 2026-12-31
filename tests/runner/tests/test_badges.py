import json
from pathlib import Path
import sys
import tempfile
import unittest
import xml.etree.ElementTree as ET

import limited

SCRIPT = Path(__file__).resolve().parents[3] / "scripts/test-badges.py"
LOGS = {
    "chromium/browser.log": "  2 skipped\n  356 passed (28.1s)\n",
    "firefox/browser.log": "  301 passed (1.2m)\n",
    "backend/backend-jf12.log": "Passed!  - Failed:     0, Passed:  8928, Skipped:     5, Total:  8933, Duration: 3 m\n",
    "frontend/frontend.log": "\u2714 a test that says pass 12\n\u2139 tests 9231\n\u2139 pass 9230\n\u2139 fail 0\n",
}


class BadgeTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.logs, self.out = Path(folder.name, "logs"), Path(folder.name, "out")
        for name, text in LOGS.items():
            path = self.logs / name
            path.parent.mkdir(parents=True)
            path.write_text(text, encoding="utf-8")

    def draw(self, results="success success skipped"):
        return limited.run([sys.executable, SCRIPT, "--logs", self.logs, "--out", self.out, "--results", results], capture_output=True, text=True)

    def label(self, name):
        return ET.parse(self.out / f"{name}.svg").getroot().get("aria-label")

    def test_counts_of_a_passed_run(self):
        self.assertEqual(self.draw().returncode, 0)
        self.assertEqual([self.label(name) for name in ("tests", "browser", "backend", "frontend")],
                         ["Tests: passing", "Browser Tests: 657", "Backend Tests: 8,928", "Frontend Tests: 9,230"])

    def test_failed_run_keeps_the_last_counts(self):
        self.out.mkdir()
        (self.out / "counts.json").write_text(json.dumps({"browser": 1, "backend": 2, "frontend": 3}))
        for result in ("failure", "cancelled"):
            self.assertEqual(self.draw("success " + result).returncode, 0)
            self.assertEqual(self.label("tests"), "Tests: failing")
            self.assertEqual(self.label("backend"), "Backend Tests: 2")

    def test_missing_count_publishes_nothing(self):
        (self.logs / "firefox/browser.log").write_text("no summary here\n")
        self.assertNotEqual(self.draw().returncode, 0)
        self.assertFalse(self.out.exists())


if __name__ == "__main__":
    unittest.main()
