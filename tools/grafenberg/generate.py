# /// script
# requires-python = ">=3.12"
# dependencies = ["osmium==4.4.0", "numpy==2.5.5", "scipy==1.18.1", "rasterio==1.5.2", "pyproj==3.8.0", "shapely==2.2.0"]
# ///
"""Build the closed Grafenberg circuit from the OSM way chain and the 1 m DTM."""

import argparse
import json
from pathlib import Path

import numpy as np
from scipy.ndimage import gaussian_filter1d, maximum_filter1d, median_filter
from scipy.spatial import cKDTree
from shapely import LineString

from itinerary import CLIPS, WAYS
from roads import itinerary
from survey import ROOT, Relief

OUTPUT = ROOT / "src/grafenberg-course/route.json"
CREDIT = "© OpenStreetMap contributors (ODbL 1.0), Geobasis NRW (dl-de/zero-2-0)"


def resample(line, spacing):
    loop = np.vstack([line, line[0]])
    ds = np.linalg.norm(np.diff(loop, axis=0), axis=1)
    metres = np.r_[0, ds.cumsum()]
    stations = np.linspace(0, metres[-1], round(metres[-1] / spacing), endpoint=False)
    return np.array([np.interp(stations, metres, v) for v in loop.T]).T


def smooth(line, sigma):
    return gaussian_filter1d(line, sigma, axis=0, mode="wrap")


def turns(line):
    dx, dz = (np.roll(line, -1, axis=0) - line)[:, :2].T
    heading = np.arctan2(dz, dx)
    return np.angle(np.exp(1j * (heading - np.roll(heading, 1))))


def riding_line(raw):
    """Filter over the seam on every pass, including the offset and tight bends."""
    axis = smooth(resample(raw, 1), 2)
    tangent = np.roll(axis, -3, axis=0) - np.roll(axis, 3, axis=0)
    right = tangent[:, ::-1] * [-1, 1] / np.linalg.norm(tangent, axis=1)[:, None]
    line = resample(smooth(axis + 0.7 * right, 6), 1)
    # Widen only the sharpest corners. Stronger filtering everywhere would
    # cut across the inside of curves on the way up to the racetrack.
    for _ in range(32):
        tight = maximum_filter1d(np.abs(turns(line)), 51, mode="wrap") > 1 / 21
        if not tight.any():
            break
        weight = smooth(tight.astype(float), 10)[:, None]
        line = resample(line + weight * (smooth(line, 5) - line), 1)
    # Preserve the walls inside turns and beside narrow sections of the
    # cycleway. Local X/Z, adjustment east/south and falloff, all in metres.
    corrections = [
        (2463, -1160, 0.1, -0.6, 14),
        (3720, -1000, -3.9, -2.7, 23),
        (3927, -1219, -0.65, -0.7, 17),
        (4000, -1333, 0.5, 0.1, 16),
        (3790, -2392, -0.3, -0.4, 12),
        (5153, -1140, 2.8, -3.9, 23),
        (5505, -966, 1.85, -4.25, 30),
        (5758, -857, 1.7, -3.7, 24),
        (6231, -782, 1.9, -1.2, 14),
        (6263, -769, -0.1, -0.6, 10),
        (6425, -790, 4.88, 1.45, 25),
        (6436, -811, -2.94, -0.3, 17),
        (6480, -847, -0.2, -0.7, 13),
        (6044, -1681, -4.1, 2.75, 35),
        (6334, -2277, -4.55, -1.85, 23),
        (6398, -2428, -4.4, -1.9, 34),
        (6428, -2499, -3.1, -1.35, 18),
        (6513, -2646, -1.6, -1.6, 18),
        (6965, -2950, 0.85, 3.5, 17),
        (4086, -4063, -0.1, -0.7, 14),
        (3722, -2369, 1.0, 2.4, 20),
        (3664, -2348, 0.1, 0.7, 14),
        (2196, -2320, -0.9, 1.65, 16),
    ]
    samples = np.arange(len(line))
    index = cKDTree(line)
    for x, z, east, south, width in corrections:
        at = index.query([x, z])[1]
        line += np.exp(-0.5 * ((samples - at) / width) ** 2)[:, None] * [east, south]
    # Blend back into the tight bend around the west end of the basilica.
    blend = np.exp(-0.5 * (np.linalg.norm(line - [6428, -790], axis=1) / 18) ** 2)
    line += blend[:, None] * (smooth(line, 7.6) - line)
    return resample(line, 1)


def profile(cache):
    vertices, surfaces, decks = itinerary(cache, WAYS, CLIPS)
    raw = np.array([v[1:] for v in vertices])
    reference = LineString(np.vstack([raw, raw[0]]))
    assert reference.is_ring
    line = riding_line(raw)
    nodes = dict(zip((v[0] for v in vertices), cKDTree(line).query(raw)[1]))
    spans = [(nodes[a], nodes[b]) for a, b in decks]
    relief = Relief(cache)
    y = relief(line)
    # DGM1 has the river bed or lower road in place of bridge decks.
    for a, b in spans:
        left, right = a - 7, b + 8
        assert 5 < left < right < len(y) - 5
        y[left:right] = np.linspace(np.median(y[left - 5 : left]), np.median(y[right : right + 5]), right - left)
    y = median_filter(y, size=9, mode="wrap")
    height = smooth(y, 22)
    # A short hump on the forest road by the stadium. Broaden this one
    # transition instead of flattening the two sustained climbs.
    d = np.linalg.norm(line - [3987, -3925], axis=1)
    weight = np.exp(-0.5 * (d / 90) ** 2)
    height += weight * (smooth(y, 37) - height)
    # Retain the length and fall of the Dachsbergweg descent while smoothing
    # individual ramps where the cycle track traverses the hillside.
    d = np.linalg.norm(line - [4650, -4180], axis=1)
    weight = np.exp(-0.5 * (d / 360) ** 2)
    height += weight * (smooth(y, 43) - height)
    path = resample(np.column_stack((line, height)), 3.8)
    path = np.round(path, 3)
    assert LineString(np.vstack([path, path[0]])[:, :2]).is_ring
    sample = cKDTree(path[:, :2]).query(line)[1]
    changes = {}
    for node, kind in surfaces:
        changes[int(sample[nodes[node]])] = kind
    assert min(changes) == 0
    # The start arch stands on the straight, 38 m past the junction.
    start = 10
    assert min(i for i in changes if i) > start and all(sample[a] > start for a, b in spans)
    surface = []
    for i, kind in sorted(changes.items()):
        if not surface or surface[-1][1] != kind:
            surface.append((max(0, i - start), kind))
    if surface[-1][1] != surface[0][1]:
        surface.append((len(path) - start, surface[0][1]))
    # One sample of abutment at either end. The smoothed path crosses the
    # streams at slightly different angles from the mapped centrelines.
    decks = [[int(sample[a]) - start - 1, int(sample[b]) - start + 1] for a, b in spans]
    return np.roll(path, -start, axis=0), decks, surface


def report(path):
    steps = np.roll(path, -1, axis=0) - path
    length = np.linalg.norm(steps, axis=1)
    stations = np.r_[0, length.cumsum()[:-1]]
    grade = 100 * steps[:, 2] / np.linalg.norm(steps[:, :2], axis=1)
    radius = length / np.maximum(np.abs(turns(path)), 1e-10)
    print(f"{len(path)} points, {length.sum():.2f} m, ascent {steps[:, 2].clip(min=0).sum():.2f} m")
    print(f"Grade {grade.min():.2f}% at {stations[grade.argmin()]:.0f}, {grade.max():.2f}% at {stations[grade.argmax()]:.0f}")
    print(f"Min radius {min(radius):.1f} m at {stations[radius.argmin()]:.0f}")
    return stations


def encode(path, decks, surfaces):
    mm = np.rint(path * 1000).astype(int)
    deltas = np.diff(mm, axis=0, prepend=[[0, 0, 0]])
    data = {"source": CREDIT, "decks": decks, "surfaces": surfaces, "deltas": deltas.tolist()}
    return json.dumps(data, ensure_ascii=False, separators=(",", ":")).replace("],[", "],\n[") + "\n"


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("cache", type=Path)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    path, decks, surfaces = profile(args.cache)
    report(path)
    text = encode(path, decks, surfaces)
    if args.check:
        if OUTPUT.read_text() != text:
            raise SystemExit("Course changed. Check splits, crossings, landmarks and the scene survey.")
    else:
        OUTPUT.write_text(text)
