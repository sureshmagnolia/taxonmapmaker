"""Run with: python -m unittest discover tests"""
import sys
import unittest
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import terrain
from coords import format_dms, parse_coord


class Coordinates(unittest.TestCase):
    def test_notations(self):
        want = 11 + 46 / 60 + 31.1 / 3600
        for text in ("11°46'31.1\"N", "11° 46′ 31.1″ N", "11 46 31.1", "N 11 46 31.1", "11:46:31.1"):
            self.assertAlmostEqual(parse_coord(text), want, places=9)
        self.assertEqual(parse_coord("-11.5"), -11.5)
        self.assertEqual(parse_coord("76.7 E", False), 76.7)

    def test_errors(self):
        for text in ("", "abc", "95", "11 75 0", "76.7E", "11.5 30"):
            with self.assertRaises(ValueError, msg=text):
                parse_coord(text)

    def test_seconds_carry(self):
        self.assertEqual(format_dms(11.99999999), "12°00'00.0\"N")


class Terrain(unittest.TestCase):
    def test_rows_become_even_steps_of_latitude(self):
        zoom, y_top, tiles = 6, 24, 7
        rows = (np.arange(tiles * 256) + 0.5) / 256 + y_top
        source = np.repeat([[terrain.tile_lat(y, zoom)] for y in rows], 4, axis=1).astype(np.float32)
        out, top, bottom = terrain.to_even_latitude(source, y_top, zoom)
        h = len(out)
        want = top - (np.arange(h) + 0.5) / h * (top - bottom)
        self.assertLess(np.abs(out[1:-1, 0] - want[1:-1]).max(), 0.001)


if __name__ == "__main__":
    unittest.main()
