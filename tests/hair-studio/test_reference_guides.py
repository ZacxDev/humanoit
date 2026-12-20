"""Run with Python -B. Set REFERENCE_GUIDES to exercise a local GroomLab build."""
import json
import os
from pathlib import Path
import runpy
import subprocess
import sys
import tempfile
import unittest

from PIL import Image, ImageDraw

script = Path(__file__).resolve().parents[2]/"scripts/fit/reference-hair.py"
api = runpy.run_path(str(script))


class GuideTests(unittest.TestCase):
    def setUp(self):
        self.front = dict(angle="front", center=[150, 130], pxPerMm=1, image="a.png", mask="m.png")
        self.side = dict(angle="left", center=[150, 130], pxPerMm=1, image="a.png", mask="m.png")
        self.views = dict(front=self.front, left=self.side)
        self.track = dict(mode="paired", lock={"name": "Side"},
                          front=[[166, 34], [230, 65], [241, 120], [232, 196]],
                          left=[[107, 34], [105, 65], [120, 120], [134, 196]])

    def test_profile_sign_height_and_limits(self):
        paired = api["paired"]
        p = paired(self.track, self.views)
        self.assertEqual(p[0], [16, 96, 43])
        self.assertEqual(api["project"](p, dict(cx=150, cy=130, scale=1, yaw=90)).tolist(), self.track["left"])
        self.track["left"][0][1] += 22
        with self.assertRaisesRegex(ValueError, "heights"):
            paired(self.track, self.views)
        self.track["left"].pop()
        with self.assertRaisesRegex(ValueError, "one to one"):
            paired(self.track, self.views)
        self.assertIsNone(api["clean"]([[0, 0, 0], [16, 88, 30]]))

    def test_layers_preserve_the_two_boundaries(self):
        locks = [dict(name=n, points=[[i, 95, 43], [80+i, 12, 60]]) for n, i in [("a", 1), ("b", 9)]]
        api["fill_layers"](locks, [dict(between=["a", "b"], name="row", count=3)])
        self.assertEqual([l["points"][0][0] for l in locks], [1, 9, 3, 5, 7])
        with self.assertRaises(ValueError):
            api["fill_layers"](locks, [dict(between=["a", "b"], name="row", count=124)])

    @unittest.skipUnless(os.environ.get("REFERENCE_GUIDES"), "optional local GroomLab core")
    def test_native(self):
        probe = os.environ["REFERENCE_GUIDES"]
        self.assertNotEqual(subprocess.run([probe], input=b"{}\n", capture_output=True).returncode, 0)
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            mask = Image.new("L", (300, 320))
            draw = ImageDraw.Draw(mask)
            draw.ellipse((37, 9, 263, 257), fill=255)
            draw.rectangle((50, 90, 250, 244), fill=255)
            mask.save(root/"m.png")
            rgb = Image.new("RGB", mask.size, "#554031")
            for x in range(36, 270, 4):
                ImageDraw.Draw(rgb).line([(150, 26), (x, 88), (x, 278)], "#917358")
            rgb.save(root/"a.png")
            cfg = dict(views=list(self.views.values()), count=32, auto=5, tracks=[self.track])
            study = root/"study.json"
            study.write_text(json.dumps(cfg))
            cmd = [sys.executable, "-B", str(script), str(study), probe, str(root/"new")]
            subprocess.run(cmd, check=True, capture_output=True)
            design = json.loads((root/"new/design.json").read_text())
            self.assertEqual(design["family"], "reference")
            self.assertGreater(len(design["locks"]), 1)
            self.assertEqual(design["locks"][0]["points"][0], [16, 96, 43])
            self.assertTrue((root/"new/editable/style.hair").is_file())
            self.assertNotEqual(subprocess.run(cmd, capture_output=True).returncode, 0)


if __name__ == "__main__":
    unittest.main()
