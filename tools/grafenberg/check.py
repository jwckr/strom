# /// script
# requires-python = ">=3.12"
# dependencies = ["osmium==4.4.0", "numpy==2.5.5", "scipy==1.18.1", "rasterio==1.5.2", "pyproj==3.8.0", "shapely==2.2.0"]
# ///
"""Compare the final, rounded riding line with the full resolution inputs."""

import argparse
import json
from pathlib import Path

import numpy as np
import osmium as osm
import shapely as geo
from scipy.spatial import cKDTree

from features import objects
from generate import OUTPUT, report
from itinerary import CLIPS, WAYS
from roads import itinerary
from survey import DATUM, Relief


def restrictions(folder, nodes):
    """Check barriers and directional restrictions at the actual way joins."""
    ids = set(nodes)
    selected = set(map(abs, WAYS))
    reader = osm.FileProcessor(folder / "stadt-261227.osm.pbf")
    for obj in reader.with_filter(osm.filter.KeyFilter("barrier", "bicycle", "restriction")):
        if obj.is_node() and obj.id in ids:
            if obj.tags.get("bicycle") in ("no", "private", "dismount"):
                raise ValueError(f"Check bicycle access at {obj.id}")
            if obj.tags.get("barrier") not in (None, "kerb", "bollard"):
                raise ValueError(f"Check barrier at {obj.id}")
        if not obj.is_relation() or obj.tags.get("type") != "restriction":
            continue
        if "bicycle" in obj.tags.get("except", "").split(";"):
            continue
        origins = {m.ref for m in obj.members if m.role == "from"} & selected
        via = [m for m in obj.members if m.role == "via"]
        if not origins or not any(m.ref in (ids if m.type == "n" else selected) for m in via):
            continue
        if len(via) != 1 or via[0].type != "n":
            raise ValueError(f"Inspect via ways in relation {obj.id}")
        targets = {m.ref for m in obj.members if m.role == "to"}
        rule = obj.tags.get("restriction:bicycle", obj.tags.get("restriction", ""))
        for a, b in zip(WAYS, WAYS[1:] + WAYS[:1]):
            if abs(a) not in origins:
                continue
            if (abs(b) in targets) != rule.startswith("only_"):
                raise ValueError(f"Check turn in relation {obj.id}")


def audit(folder):
    vertices, _, _ = itinerary(folder, WAYS, CLIPS)
    restrictions(folder, [n for n, x, z in vertices])
    reference = geo.LinearRing([(x, z) for n, x, z in vertices])
    survey = json.loads(OUTPUT.read_text())
    path = np.cumsum(survey["deltas"], axis=0) / 1000
    points = path[:, :2]
    ring = geo.LinearRing(points)
    assert ring.is_simple and reference.is_simple
    report(path)
    errors = geo.distance(geo.points(points), reference)
    residual = abs(Relief(folder)(points) - path[:, 2])
    print(f"OSM line: {reference.length:.2f} m")
    for name, samples in (("Plan", errors), ("DGM1 incl. bridges", residual)):
        print(f"{name}: mean {samples.mean():.3f}, p95 {np.percentile(samples, 95):.3f}, max {samples.max():.3f} m")
    print(f"NHN: {path[:, 2].min() + DATUM:.2f} to {path[:, 2].max() + DATUM:.2f} m")
    # Avoid counting neighbouring samples, also across the start line.
    i, j = cKDTree(points).query_pairs(30, output_type="ndarray").T
    separate = np.minimum(j - i, len(points) + i - j) > 20
    gaps = np.linalg.norm(points[i[separate]] - points[j[separate]], axis=1)
    print(f"Closest non-local samples: {gaps.min():.2f} m")
    assert gaps.min() > 15

    corridor = ring.buffer(10)
    geo.prepare(corridor)
    gaps, shelters = [], []
    for ref, tags, shape in objects(folder, buildings_only=True):
        if not corridor.intersects(shape):
            continue
        gap = shape.distance(ring)
        if tags.get("amenity") == "shelter":
            if gap < 4:
                shelters.append(ref)
        else:
            gaps.append((gap, ref))
    print("Transit shelters within 4 m:", ", ".join(sorted(shelters)))
    gap, ref = min(gaps)
    print(f"Other building footprints: min {gap:.2f} m ({ref})")
    assert gap > 4


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("cache", type=Path)
    audit(parser.parse_args().cache)
