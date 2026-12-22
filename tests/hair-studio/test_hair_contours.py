"""Run with python3 -B tests/hair-studio/test_hair_contours.py."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]/"scripts/fit"))
from hair_contours import compare_contours, suggest_cheek


def contours():
    return {key: {y: 90-y/5 for y in range(50, -101, -10)}
            for key in ("leftOuter", "leftInner", "rightOuter", "rightInner")}


class ContourTest(unittest.TestCase):
    def test_local_dent_even_when_mean_is_low(self):
        actual = contours()
        actual["rightOuter"][-20] -= 5
        result = compare_contours(contours(), actual)
        edge = result["contours"]["rightOuter"]
        self.assertLess(edge["meanAbsMm"], 1)
        self.assertEqual((edge["excessDipMm"], edge["heightMm"]), (5, -20))
        self.assertEqual(len(result["warnings"]), 1)
        self.assertFalse(compare_contours(actual, actual)["warnings"])

    def test_missing_is_unmeasured(self):
        actual = contours()
        actual["leftInner"].clear()
        result = compare_contours(contours(), actual)
        self.assertTrue(result["warnings"])
        self.assertIsNone(result["contours"]["leftInner"]["excessDipMm"])
        self.assertIsNone(suggest_cheek({"family": "bob"}, result["contours"]))

    def test_inner_edges_have_independent_feedback(self):
        actual = contours()
        for key in ("leftInner", "rightInner"):
            for y in range(-50, 0, 10):
                actual[key][y] -= 5
        result = compare_contours(contours(), actual)["contours"]
        self.assertEqual(result["leftOuter"]["meanAbsMm"], 0)
        self.assertEqual(suggest_cheek({"family": "bob"}, result), 10)
        self.assertIsNone(suggest_cheek({"family": "waves"}, result))
        self.assertIsNone(suggest_cheek({"family": "bob", "tuck": "left"}, result))


if __name__ == "__main__":
    unittest.main()
