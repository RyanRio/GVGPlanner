"""Regression tests for bot/screenshot_reader.py against real results screenshots.

Run: python -m unittest discover -s bot/test -p "test_*.py"
Screenshots live in bot/test/fixtures/screenshots/ (git-ignored by default: they can show
players' in-game names). Tests skip when the fixtures or tesseract are missing.
"""
import json, os, shutil, sys, unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
import screenshot_reader as reader  # noqa: E402

FIXTURES = os.path.join(HERE, "fixtures", "screenshots")
EXPECTED = os.path.join(FIXTURES, "expected.json")


@unittest.skipUnless(os.path.exists(EXPECTED), "screenshot fixtures not present")
@unittest.skipUnless(shutil.which(reader.TESSERACT) or os.path.exists(reader.TESSERACT), "tesseract not installed")
class ReadsRealScreenshots(unittest.TestCase):
    def test_fixtures(self):
        expected = json.load(open(EXPECTED, encoding="utf-8"))
        for name, want in expected.items():
            with self.subTest(name):
                got = reader.read(os.path.join(FIXTURES, name + ".png"))
                self.assertTrue(got["isResultScreen"])
                for key in ("leaderName", "tickets", "baseScore", "damageDealtPercent", "score", "cleared"):
                    self.assertEqual(got.get(key), want[key], key)
                # Cheers are also reported separately, so only the cheer box being found matters.
                self.assertEqual(got.get("cheer") is not None, want["cheer"] is not None, "cheer")
                hp = [u["hpPercent"] for u in got["units"]]
                self.assertEqual(len(hp), len(want["hp"]))
                for a, b in zip(hp, want["hp"]):
                    self.assertLessEqual(abs(a - b), 1)


class Helpers(unittest.TestCase):
    def test_leader_header_cleanup(self):
        self.assertEqual(reader.clean_leader("Challenge Chuck: Part 1"), "Chuck")
        self.assertEqual(reader.clean_leader("VS. Debora"), "Debora")
        self.assertEqual(reader.clean_leader("Challenge Brock (Ultra Hard)"), "Brock")
        self.assertIsNone(reader.clean_leader(""))


if __name__ == "__main__":
    unittest.main()
