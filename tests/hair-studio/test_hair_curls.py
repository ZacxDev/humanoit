"""Run with python3 -B tests/hair-studio/test_hair_curls.py."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]/"scripts/fit"))
from hair_curls import curl_review


def pair(a, b, reliable=True):
    return dict(reference=dict(reliable=True, swingDeg=a, wavelengthMm=32),
                fitted=dict(reliable=reliable, swingDeg=b))


class CurlReviewTest(unittest.TestCase):
    def test_guard_incomplete_and_conflicting_angles(self):
        for views in (dict(front=pair(14, 4, False)),
                      dict(front=pair(14, 5), profile=pair(12, 5, False)),
                      dict(front=pair(14, 5), profile=pair(9, 15))):
            result = curl_review(views, {})
            self.assertIsNone(result["trial"])
            self.assertTrue(result["warnings"])

    def test_estimate_then_refine_without_stacking(self):
        result = curl_review(dict(front=pair(16, 8), profile=pair(12, 6)), {})
        self.assertEqual(result["trial"]["pitch"], 128)
        self.assertEqual(result["views"]["profile"]["missingSwingDeg"], 6)
        design = {"curl": {"radius": 15, "groups": ["Back"]}}
        trial = curl_review(dict(front=pair(12, 22)), design)["trial"]
        self.assertEqual(trial, {"radius": 11, "groups": ["Back"]})
        self.assertEqual(design["curl"]["radius"], 15)

    def test_leave_a_good_fit_alone(self):
        self.assertIsNone(curl_review(dict(front=pair(15, 15)), {})["trial"])


if __name__ == "__main__":
    unittest.main()
