# /// script
# requires-python = ">=3.12"
# dependencies = ["numpy==2.5.5", "scipy==1.18.1", "rasterio==1.5.2", "pyproj==3.8.0"]
# ///
"""Fahneburgstraße. Sample DGM1 at existing 2 m terrain vertices, in scene centimetres."""

import argparse
import hashlib
import json
import subprocess
from pathlib import Path

import numpy as np

from survey import ROOT, Relief

TILE = "dgm/dgm1_32_348_5680_1_nw_2022.tif"
DEST = ROOT / "src/grafenberg/fahneburgBanks.json"


def banks(cache):
    hashes = Path(__file__).with_name("sources.sha256").read_text().splitlines()
    digest = hashlib.sha256((cache / TILE).read_bytes()).hexdigest()
    if f"{digest}  {TILE}" not in hashes:
        raise ValueError(f"Unexpected DGM1 tile: {TILE}")
    relief = Relief(cache, (348, 5680, 349, 5681))
    route = json.loads((ROOT / "src/grafenberg-course/route.json").read_text())
    line = np.cumsum(route["deltas"], axis=0) / 1000
    stations = np.r_[0, np.cumsum(np.linalg.norm(np.diff(line, axis=0), axis=1))]

    def at(s):
        return np.stack([np.interp(s, stations, v) for v in line.T], axis=-1)

    # Reference height along the outer edge of streetLife.ts's parking strip.
    # A common offset avoids copying individual bumps into the paving panels.
    s = np.arange(5150, 5351)
    tangent = (at(s + 3) - at(s - 3))[:, :2]
    right = tangent[:, ::-1] * [-1, 1] / np.linalg.norm(tangent, axis=1)[:, None]
    edge = relief(at(s)[:, :2] + 7.8 * right)
    rise = np.median(edge - at(s)[:, 2])

    # Same tangent as course.at(5250). Keep one triangle's diagonal beyond
    # the 110 x 24 m half-extents, including the two transition strips.
    a, centre, b = at([5247, 5250, 5253])[:, :2]
    dx, dz = (b - a) / np.linalg.norm(b - a)
    x, z = np.arange(-116, 117, 2) + 2 * np.rint(centre[:, None] / 2)
    u, v = x[:, None] - centre[0], z - centre[1]
    inside = (abs(u * dx + v * dz) <= 113) & (abs(v * dx - u * dz) <= 27)
    i, j = inside.nonzero()
    points = np.column_stack([x[i], z[j]])
    heights = np.rint(relief(points) * 100).astype(int)
    # First value of each west-to-east column is its northern z in metres.
    columns = []
    for east in np.unique(points[:, 0]):
        use = points[:, 0] == east
        columns.append([int(points[use, 1].min()), *heights[use].tolist()])
    return {
        "source": "© OpenStreetMap contributors (ODbL 1.0), Geobasis NRW DGM1 2022 (dl-de/zero-2-0)",
        "apronRise": round(100 * rise),
        "west": int(points[0, 0]),
        "columns": columns,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("cache", type=Path)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    data = banks(args.cache)
    if args.check:
        if data != json.loads(DEST.read_text()):
            raise SystemExit(f"Out of date: {DEST.name}")
    else:
        formatted = subprocess.run(
            [ROOT / "node_modules/.bin/prettier", "--stdin-filepath", DEST],
            input=json.dumps(data, ensure_ascii=False),
            text=True,
            capture_output=True,
            check=True,
        )
        DEST.write_text(formatted.stdout)
