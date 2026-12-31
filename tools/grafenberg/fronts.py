# /// script
# requires-python = ">=3.12"
# dependencies = ["numpy==2.5.5", "scipy==1.18.1", "pyproj==3.8.0", "shapely==2.2.0", "pillow==13.0.0"]
# ///
"""Select real street fronts from the municipal open 3D model for one TWN1 atlas."""

import argparse
import json
import sys
from collections import Counter, defaultdict
from pathlib import Path

import numpy as np
import shapely as geo
from scipy.spatial import cKDTree

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools/twin"))
from bake import bake, patches
from selection import project
from tiles import Cache, buildings


def candidates():
    source = json.loads((ROOT / "src/grafenberg-course/route.json").read_text())
    line = np.cumsum(source["deltas"], axis=0)[:, :2] / 1000
    route = geo.LineString(np.vstack([line, line[0]]))
    rows = json.loads((ROOT / "src/grafenberg/sites.json").read_text())["buildings"]
    blocks = np.array([geo.Polygon(np.reshape(coords, (-1, 2)) / 10) for h, kind, *coords in rows])
    anchors = [((x + 5) // 10, (z + 5) // 10) for h, k, x, z, *_ in rows]
    counts = Counter(anchors)
    area = geo.area(blocks)
    gaps = geo.distance(blocks, route)
    # No replacement on an ambiguous anchor. Check neighbouring houses too,
    # even when their frontages lie outside the 23 m selection band.
    first = (gaps <= 23) & (area > 43) & (area < 5500)
    bounds = geo.union_all(blocks[first]).buffer(14)
    selected = {i for i in np.flatnonzero(first) if counts[anchors[i]] == 1}
    return route, blocks, anchors, bounds, selected


def match(cache, route, blocks, bounds, selected):
    index = geo.STRtree(blocks)
    corridor = route.buffer(4.05)
    geo.prepare(corridor)
    geo.prepare(bounds)
    parts = defaultdict(list)
    for uri, origin in cache.leaves(bounds=bounds):
        for surfaces in buildings(cache.read(uri), origin):
            xyz = np.concatenate([surface.xyz for surface in surfaces])
            lo, hi = xyz.min(0), xyz.max(0)
            envelope = geo.box(lo[0], lo[2], hi[0], hi[2])
            if not bounds.intersects(envelope) or hi[1] - lo[1] < 2:
                continue
            hits = index.query(envelope)
            if not any(j in selected for j in hits):
                continue
            footprint = project(surfaces)
            if footprint.area < 4 or corridor.intersects(footprint):
                continue
            overlap = geo.area(geo.intersection(footprint, blocks[hits]))
            k = np.argmax(overlap)
            block = hits[k]
            if block not in selected or overlap[k] < footprint.area * 0.74:
                continue
            # A building shared with a neighbouring row should never show
            # two walls or an extra roof through the more detailed replacement.
            if (overlap.sum() - overlap[k]) > max(10, footprint.area * 0.08):
                continue
            parts[block].append((footprint, surfaces))
    for block, data in parts.items():
        area = geo.union_all([g for g, _ in data])
        coverage = area.intersection(blocks[block]).area / blocks[block].area
        if coverage >= 0.72:
            yield block, [s for _, row in data for s in row]


def weight(patch, road):
    """Allocate most of the atlas to fronts visible from the saddle."""
    xyz = patch.surface.xyz
    a, b, c = xyz.reshape(-1, 3, 3).transpose(1, 0, 2)
    normal = np.cross(b - a, c - a).sum(0)
    normal /= max(1e-8, np.linalg.norm(normal))
    x, _, z = xyz.mean(0)
    gap, i = road.query([x, z])
    toward = (road.data[i] - [x, z]) / max(gap, 0.01)
    front = normal[[0, 2]] @ toward
    facing = 0.34 if abs(normal[1]) > 0.48 else 0.22 if front < -0.3 else 0.65 if front < 0.24 else 1.65
    return facing * np.clip(18 / max(1, gap), 0.5, 1.65)


def build(cache, path):
    route, blocks, anchors, bounds, selected = candidates()
    road = cKDTree(np.array(route.coords))
    items, replacements = [], set()
    for block, surfaces in match(cache, route, blocks, bounds, selected):
        point = blocks[block].centroid
        fraction = route.project(point, normalized=True)
        chunk = int(fraction * 15) % 15
        floor = min(s.xyz[:, 1].min() for s in surfaces)
        replacements.add(anchors[block])
        for surface in surfaces:
            for patch in patches(surface, chunk, floor):
                patch.priority = weight(patch, road)
                items.append(patch)
    print(f"{len(replacements)} of {len(selected)} street fronts matched", flush=True)
    bake(path, replacements, items, skirt=6)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("cache", type=Path)
    parser.add_argument("--out", type=Path, default=ROOT / "public/grafenberg/ufer.bin")
    args = parser.parse_args()
    build(Cache(args.cache / "twin", True), args.out)
