# /// script
# requires-python = ">=3.12"
# dependencies = ["numpy==2.5.5", "scipy==1.18.1", "rasterio==1.5.2", "pyproj==3.8.0"]
# ///
"""From Strom's project root. Supply DGM cache, unmodified mesh nodes and a new output file."""
import argparse
import hashlib
import json
from itertools import groupby
from pathlib import Path

import numpy as np
from scipy import sparse
from scipy.sparse.linalg import spsolve
from scipy.spatial import cKDTree

from survey import Relief


def fit(street, start, end, relief, terrain):
    # Horizontal distance along the simplified OSM line, just as in town.ts.
    width = street[0]
    road = width == 5
    axis = np.array(street[1:]).reshape(-1, 2) / 10
    lengths = np.r_[0, np.cumsum(np.linalg.norm(np.diff(axis, axis=0), axis=1))]

    def at(s):
        return np.stack([np.interp(s, lengths, c) for c in axis.T], axis=-1)

    lo, hi = (-6, 11) if road else (-4, 6)
    s = np.arange(start, end + 0.1, 0.5)
    off = np.arange(lo, hi + 0.1, 0.5)
    m, n = len(s), len(off)
    center = at(s)
    vec = at(s + 3) - at(s - 3)
    right = vec[:, ::-1] * [-1, 1] / np.linalg.norm(vec, axis=1)[:, None]
    samples = (center[:, None, :] + right[:, None, :] * off[:, None]).reshape(-1, 2)
    y = relief(samples)

    # Matrix of barycentric weights on the two triangles of each 2 m square.
    nw = np.floor(samples / 2).astype(int) * 2
    dx, dz = ((samples - nw) / 2).T
    corner = nw + 2 * np.stack([dx > dz, dx <= dz], axis=1)
    nodes = np.stack([nw, nw + 2, corner], axis=1)
    weights = np.stack([1 - np.maximum(dx, dz), np.minimum(dx, dz), abs(dx - dz)], axis=1)
    points, idx = np.unique(nodes.reshape(-1, 2), axis=0, return_inverse=True)
    a = sparse.csr_matrix((weights.ravel(), (np.arange(len(samples)).repeat(3), idx.ravel())),
                          shape=(len(samples), len(points)))
    h0, sep = np.array([terrain[tuple(point)] for point in points]).T
    r, ip = cKDTree(center).query(points)
    side = np.sign(((points - center[ip]) * right[ip]).sum(axis=1)) * r
    taper = np.clip(np.minimum.reduce([(s[ip]-start)/10, (end-s[ip])/10,
                                       (hi-side)/2, (side-lo)/2]), 0, 1)
    # Pin every layer touching the 8 m corridor, including diagonal edges.
    active = (sep > 10.85) & (taper > 0)

    # Weighted DGM observations and second differences *along* the tread.
    # A constant longitudinal grade contributes zero at any inclination.
    on = abs(off) <= width / 2
    crest = road & (off >= 6.5)
    accuracy = np.tile(np.where(on, 9., np.where(crest, 4., 2.)), m)
    bend = np.tile(np.where(on, 130., np.where(crest, 28., 9.)), m-2)
    second = a[:-2*n] - 2*a[n:-n] + a[2*n:]
    system = sparse.vstack([sparse.diags(accuracy) @ a, sparse.diags(bend) @ second]).tocsr()
    target = np.r_[accuracy*y, np.zeros(len(bend))]
    # Limit changes of cross-slope on the bank, including the hedge at Gallberg.
    # One row per horizontal or vertical mesh edge. The target is its old rise.
    pairs = cKDTree(points).query_pairs(2.01, output_type="ndarray")
    gradient = sparse.csr_matrix(
        (np.tile([1., -1.], len(pairs)), (np.arange(len(pairs)).repeat(2), pairs.ravel())),
        shape=(len(pairs), len(points)),
    )
    system = sparse.vstack([system, 4 * gradient]).tocsr()
    target = np.r_[target, 4 * (gradient @ h0)]
    free = system[:, active]
    change = spsolve(free.T @ free + 0.1*sparse.eye(free.shape[1]), free.T @ (target-system @ h0))
    cm = np.rint(100 * (h0[active] + taper[active]*change)).astype(int)
    return [(int(x), int(z), int(h)) for (x,z), h in zip(points[active], cm)]


def columns(data):
    for x, group in groupby(sorted(data), lambda row: row[0]):
        column = []
        for _, z, value in group:
            if column and z != column[1] + 2 * (len(column) - 2):
                yield column
                column = []
            if not column:
                column = [x, z]
            column.append(value)
        yield column


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("cache", type=Path)
    parser.add_argument("grid", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    terrain = {(x, z): (y, gap) for x, z, y, gap, *_ in json.loads(args.grid.read_text())}
    streets = json.loads(Path("src/grafenberg/sites.json").read_text())["streets"]
    hashes = Path("tools/grafenberg/sources.sha256").read_text().splitlines()
    data = []
    for east, north, runs in [(350, 5679, [(1087, 390, 708), (1087, 72, 204)]),
                              (348, 5681, [(52, 408, 544)])]:
        tile = f"dgm/dgm1_32_{east}_{north}_1_nw_2022.tif"
        digest = hashlib.sha256((args.cache / tile).read_bytes()).hexdigest()
        if f"{digest}  {tile}" not in hashes:
            raise ValueError(f"Unexpected DGM1 tile: {tile}")
        relief = Relief(args.cache, (east, north, east+1, north+1))
        for i, start, end in runs:
            data.extend(fit(streets[i], start, end, relief, terrain))
    payload = {"source": "© OpenStreetMap contributors (ODbL 1.0), Geobasis NRW DGM1 2022 (dl-de/zero-2-0)",
               "columns": list(columns(data))}
    with args.output.open("x") as out:
        json.dump(payload, out, ensure_ascii=False)


if __name__ == "__main__":
    main()
