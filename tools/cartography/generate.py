# /// script
# requires-python = ">=3.13"
# dependencies = ["osmium==4.4.0", "shapely==2.2.0"]
# ///
"""Bake local SVG paths from a regional OSM extract. See src/cartography/README.md."""

import argparse
import json
from collections import defaultdict
from pathlib import Path

import osmium
import shapely as geo
from shapely.affinity import affine_transform


OUTPUT = Path(__file__).resolve().parents[2] / "src/cartography/map.json"
# Leave room for a square overview centred on the long course.
BOUNDS = {
    "rhine": geo.box(-14000, -17500, 5000, 3500),
    "paderborn": geo.box(-7300, -6350, 5500, 10700),
    "grafenberg": geo.box(-3500, -8800, 12000, 4900),
    "havel": geo.box(-7100, -5350, 5350, 9250),
}
PROJECTIONS = {
    "rhine": (6.77, 51.23, 69700, 111250),
    "paderborn": (8.751818, 51.723106, 69130, 111260),
    "grafenberg": (6.77, 51.23, 69700, 111250),
    "havel": (13.25, 52.49, 67900, 111270),
}
AREA_KEYS = ("landuse", "natural", "leisure", "waterway")
ROADS = {
    "motorway": "major", "trunk": "major", "primary": "major",
    "secondary": "minor", "tertiary": "minor",
    "unclassified": "local", "residential": "streets", "living_street": "streets",
    "pedestrian": "streets",
}
# (minimum area in m², simplification tolerance in m), fine then coarse.
AREAS = {
    "water": ((800, 2.7), (14500, 11)),
    "woods": ((2300, 4), (22000, 22)),
    "parks": ((3100, 4), (31000, 24)),
    "urban": ((5000, 8), (42000, 29)),
}


def line_layer(tags):
    if tags.get("area") == "yes":
        return None
    if tags.get("railway") in ("rail", "light_rail", "tram") and tags.get("tunnel") != "yes":
        # The Krefeld harbour railway is tagged service=yard, usage=industrial.
        if tags.get("service") not in ("siding", "spur", "yard", "crossover") or (
            tags.get("usage") == "industrial" and tags.get("name")
        ):
            return "rail"
    road = tags.get("highway", "")
    if (road == "track" and tags.get("tracktype") in ("grade1", "grade2")) or (
        road == "service" and tags.get("name") and not tags.get("service")
    ):
        return "access"
    layer = ROADS.get(road.removesuffix("_link"))
    return layer + "_link" if layer and road.endswith("_link") else layer


def area_layer(tags):
    land, natural, leisure = tags.get("landuse"), tags.get("natural"), tags.get("leisure")
    if natural == "water" or tags.get("waterway") in ("dock", "riverbank"):
        if tags.get("water") == "river" or tags.get("waterway") == "riverbank":
            return "river"
        return "water"
    if natural == "wood" or land == "forest":
        return "woods"
    if leisure in ("park", "garden", "golf_course", "common") or land in (
        "recreation_ground", "village_green", "cemetery", "allotments"
    ):
        return "parks"
    if natural == "grassland" or land in ("meadow", "grass"):
        return "grass"
    if land in ("residential", "industrial", "commercial", "retail"):
        return "urban"
    return None


def read_pbf(path, region):
    # Sparse node locations scale with the extract, independent of global OSM IDs.
    source = (
        osmium.FileProcessor(path, thread_pool=osmium.io.ThreadPool(1))
        .with_locations("sparse_mem_array")
        .with_areas(osmium.filter.KeyFilter(*AREA_KEYS))
        .with_filter(osmium.filter.EntityFilter(osmium.osm.WAY | osmium.osm.AREA))
        .with_filter(osmium.filter.KeyFilter(*AREA_KEYS, "highway", "railway"))
    )
    bounds = BOUNDS[region]
    lon, lat, dx, dz = PROJECTIONS[region]
    wgs84 = affine_transform(bounds, [1 / dx, 0, 0, -1 / dz, lon, lat])
    geo.prepare(wgs84)
    factory = osmium.geom.WKBFactory()
    layers = defaultdict(list)
    for obj in source:
        key = line_layer(obj.tags) if obj.is_way() else area_layer(obj.tags)
        if not key:
            continue
        wkb = factory.create_linestring(obj) if obj.is_way() else factory.create_multipolygon(obj)
        shape = geo.from_wkb(wkb)
        if not wgs84.intersects(shape):
            continue
        shape = affine_transform(shape, [dx, 0, 0, -dz, -lon * dx, lat * dz])
        if not shape.is_valid:
            shape = geo.make_valid(shape)
        if not bounds.covers(shape):
            shape = bounds.intersection(shape)
        layers[key].append(shape)
    return layers


def parts(shape, kind):
    """Intersections at the map edge may also contain isolated points or lines."""
    if isinstance(shape, kind) and not shape.is_empty:
        yield shape
    elif hasattr(shape, "geoms"):
        for item in shape.geoms:
            yield from parts(item, kind)


def lines(raw, name, focus, overview):
    # Keep through roads (including the swing bridge) in the large overview.
    ways = list(raw[name])
    if not overview:
        ways.extend(g for g in raw[name + "_link"] if focus.intersects(g))
        if name == "local":
            ways.extend(raw["streets"])
            ways.extend(g for g in raw["access"] if g.length > 70)
    segments = [part for way in ways for part in parts(way, geo.LineString)]
    merged = geo.line_merge(geo.MultiLineString(segments))
    for line in parts(merged, geo.LineString):
        outside = not focus.intersects(line)
        coarse = overview or outside
        if (outside and name == "local") or line.length < (23 if coarse else 7):
            continue
        line = line.simplify(14 if coarse else 2.8, preserve_topology=False)
        if line.length <= 2000:
            if not line.is_empty:
                yield line
            continue
        # Keep the bounding box of a motorway or railway local to each query.
        points = list(line.segmentize(1600).coords)
        start = 0
        for i in range(1, len(points)):
            if i == len(points) - 1 or max(abs(points[i][j] - points[start][j]) for j in (0, 1)) > 1500:
                yield geo.LineString(points[start:i + 1])
                start = i


def riding_water(region):
    """Reuse the scene's OSM shorelines, including channels mapped as centre lines."""
    source = {"paderborn": "paderborn/lakes.json", "grafenberg": "grafenberg/ponds.json"}.get(region)
    if not source:
        return None
    sheets = json.loads((OUTPUT.parent.parent / source).read_text())["water"]
    polygons = []
    for sheet in sheets:
        rings = [
            [(x / 10, z / 10) for x, z in zip(row[::2], row[1::2])]
            for row in sheet["rings"]
        ]
        polygons.append(geo.make_valid(geo.Polygon(rings[0], rings[1:])))
    return geo.union_all(polygons, grid_size=1)


def areas(merged, name, focus, overview, shores=None):
    polygons = []
    for polygon in parts(merged, geo.Polygon):
        coarse = overview or not focus.intersects(polygon)
        minimum, tolerance = AREAS[name][coarse]
        # Keep recognisable ponds and islands at both scales. Narrow channels
        # can disappear altogether when simplified like a large open lake.
        waterside = shores is not None and shores.intersects(polygon)
        if waterside:
            minimum, tolerance = (900, 3) if overview else (160, 1)
        if polygon.area < minimum:
            continue
        holes = [r for r in polygon.interiors if geo.Polygon(r).area > minimum * 0.45]
        polygons.append(geo.Polygon(polygon.exterior, holes).simplify(tolerance, preserve_topology=waterside))
    # Dissolve any new overlaps after simplification so evenodd cannot cancel fills.
    for polygon in parts(geo.union_all(polygons, grid_size=1), geo.Polygon):
        if polygon.area > 300:
            yield polygon


def svg_path(coords, closed=False):
    # Absolute start, relative integer deltas. A minus sign separates SVG numbers.
    points = [(round(x), round(z)) for x, z in coords]
    if closed:
        points.pop()
    offsets = []
    for (x, z), (a, b) in zip(points, points[1:]):
        if (x, z) != (a, b):
            offsets.extend((a - x, b - z))
    if not offsets:
        return ""
    x, z = points[0]
    return f"M{x} {z}l" + " ".join(map(str, offsets)).replace(" -", "-") + ("Z" if closed else "")


def encode(shapes):
    paths = {}
    for shape in shapes:
        if isinstance(shape, geo.Polygon):
            d = svg_path(shape.exterior.coords, True)
            d += "".join(svg_path(r.coords, True) for r in shape.interiors)
        else:
            d = svg_path(shape.coords)
        if d:
            paths[d] = tuple(round(v) for v in shape.bounds)
    return paths


def add(groups, name, d, bounds):
    # Bucket by BOTH corners, then retain the exact combined bounds. Keep whole
    # polygons with their holes, avoiding tile seams and duplicated geometry.
    bucket = tuple(n // 1200 for n in bounds)
    group = groups.setdefault(bucket, {"bounds": bounds})
    x, z, a, b = group["bounds"]
    group["bounds"] = [min(x, bounds[0]), min(z, bounds[1]), max(a, bounds[2]), max(b, bounds[3])]
    group[name] = group.get(name, "") + d


def build(raw, region):
    if region == "paderborn":
        raw["water"].extend(raw["river"])
        focus = geo.union_all([geo.box(-4900, -1200, 3500, 8400), geo.box(-7000, -5600, 1600, 750)])
    elif region == "havel":
        # A long channel through lakes with several islands and side arms.
        # Keep *all* water surfaces and their holes in the same OSM layer.
        raw["water"].extend(raw["river"])
        focus = geo.Polygon([
            (-5100, -3600), (3150, -3600), (3150, 1800),
            (-1650, 7870), (-5500, 7750), (-5500, 1600),
        ])
    else:
        # Only the main channel belongs to the course renderer. Keep small arms and
        # marinas (one tagged water=river), as well as both cities' harbour basins.
        rhine = geo.union_all([g for g in raw["river"] if g.area > 100000])
        if rhine.is_empty:
            raise ValueError("No Rhine area found. Supply the complete Düsseldorf extract.")
        focus = rhine.simplify(40).buffer(2500).union(geo.box(-4300, -3500, 2300, 3000))
        focus = focus.intersection(geo.box(-10800, -16000, 2500, 3200))
        if region == "grafenberg":
            focus = geo.box(-500, -6500, 9600, 1800)
        raw["water"].extend(g for g in raw["river"] if g.area <= 100000)
    geo.prepare(focus)
    raw["parks"].extend(g for g in raw["grass"] if g.area >= 10000)
    groups = {"shared": {}, "near": {}, "overview": {}}
    for name in ("major", "minor", "local", "rail", *AREAS):
        if name in AREAS:
            merged = geo.union_all([g for g in raw[name] if g.area >= 700], grid_size=1)
            shores = riding_water(region) if name == "water" else None
            if shores is not None:
                # The two sources share nearly identical outer banks. Only add
                # open reaches missing from the polygon layer, not rounding slivers.
                added = [p for p in parts(shores.difference(merged), geo.Polygon) if p.area > 100]
                merged = geo.union_all([merged, *added], grid_size=1)
                geo.prepare(shores)
            near = encode(areas(merged, name, focus, False, shores))
            far = encode(areas(merged, name, focus, True, shores))
        else:
            near = encode(lines(raw, name, focus, False))
            far = encode(lines(raw, name, focus, True))
        for d, bounds in near.items():
            level = "shared" if d in far else "near"
            add(groups[level], name, d, bounds)
            far.pop(d, None)
        for d, bounds in far.items():
            add(groups["overview"], name, d, bounds)
    return {key: list(group.values()) for key, group in groups.items()}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pbf", type=Path)
    parser.add_argument("--region", choices=BOUNDS, default="rhine")
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    if args.output is None:
        args.output = OUTPUT if args.region == "rhine" else OUTPUT.with_name(args.region + ".json")
    data = {
        "attribution": "© OpenStreetMap contributors",
        "license": "https://opendatacommons.org/licenses/odbl/1-0/",
        **build(read_pbf(args.pbf, args.region), args.region),
    }
    text = json.dumps(data, ensure_ascii=False, separators=(",", ":")).replace("},{", "},\n{")
    args.output.write_text(text + "\n", encoding="utf-8")
    print(f"{args.output} ({args.output.stat().st_size / 1024:.1f} KiB)")
