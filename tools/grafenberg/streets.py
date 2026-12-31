# /// script
# requires-python = ">=3.12"
# dependencies = ["osmium==4.4.0", "numpy==2.5.5", "scipy==1.18.1", "rasterio==1.5.2", "pyproj==3.8.0", "shapely==2.2.0"]
# ///
"""Street sections, tramways and small sites. Uses the published line, never writes it."""

import argparse
import json
from pathlib import Path

import numpy as np
import osmium as osm
import shapely as geo
from scipy.ndimage import gaussian_filter1d

from imagery import Imagery
from itinerary import CLIPS, WAYS
from landscape import DEST, ROADS, quantize
from survey import Relief, project


def read(name):
    return json.loads((DEST / f"{name}.json").read_text())


def coords(row):
    return np.reshape(row, (-1, 2)) / 10


class Route:
    def __init__(self):
        route = read("../grafenberg-course/route")
        self.credit = route["source"]
        p = np.cumsum(route["deltas"], axis=0) / 1000
        self.loop = np.vstack([p, p[0]])
        self.line = geo.LineString(self.loop[:, :2])
        self.station = np.r_[0, np.cumsum(np.linalg.norm(np.diff(self.loop, axis=0), axis=1))]
        self.length = np.r_[0, np.cumsum(np.linalg.norm(np.diff(self.loop[:, :2], axis=0), axis=1))]

    def at(self, s):
        return np.stack([np.interp(s % self.station[-1], self.station, v) for v in self.loop[:, :2].T], -1)

    def tangent(self, s):
        v = self.at(s + 3.8) - self.at(s - 3.8)
        return v / np.linalg.norm(v, axis=-1, keepdims=True)

    def offset(self, s, lateral):
        return self.at(s) + self.tangent(s)[..., ::-1] * [-1, 1] * np.expand_dims(lateral, -1)

    def locate(self, point):
        return round(np.interp(self.line.project(point), self.length, self.station))


def survey(cache, route):
    area = route.line.buffer(102)
    geo.prepare(area)
    reader = osm.FileProcessor(cache / "stadt-261227.osm.pbf").with_locations("sparse_mem_array")
    keys = ("amenity", "highway", "railway", "area:highway", "barrier", "natural", "landuse", "building")
    for obj in reader.with_filter(osm.filter.KeyFilter(*keys)):
        if obj.is_node():
            if not (
                obj.tags.get("highway") in ("crossing", "traffic_signals")
                or obj.tags.get("amenity") in ("waste_basket", "bicycle_parking", "post_box")
                or obj.tags.get("barrier") == "bollard"
            ):
                continue
            point = geo.Point(project(obj.lon, obj.lat))
            if area.contains(point):
                yield dict(obj.tags), point, None
        elif obj.is_way() and len(obj.nodes) >= 2:
            if "building" in obj.tags and obj.tags["building"] not in ("garage", "garages"):
                continue
            line = geo.LineString([project(n.lon, n.lat) for n in obj.nodes])
            if area.intersects(line):
                yield dict(obj.tags), line, obj


def width(t):
    if t.get("width", "").replace(".", "", 1).isdigit():
        return float(t["width"])
    if t.get("lanes", "").isdigit():
        return max(3.5, 3.15 * int(t["lanes"]))
    return ROADS.get(t["highway"], 3.5)


def profile(t, reverse):
    """Decimetres, left to right. Preserve the 4 m playable strip on narrow paths."""
    road = t["highway"]
    if road not in ("residential", "secondary", "tertiary", "unclassified"):
        return [20, 20, 0, 0, 0]
    total = min(80, max(40, round(width(t) * 10)))
    right = max(20, (total - 14) // 2)
    sides = ["right", "left"] if reverse else ["left", "right"]

    def sidewalk(side):
        value = t.get("sidewalk:" + side, t.get("sidewalk:both", t.get("sidewalk")))
        return 17 if value in ("yes", "both", side, "separate") else 0

    # Benderstraße has tracks in the carriageway.
    marked = t.get("lane_markings") != "no" and t.get("lanes") == "2" and road == "tertiary"
    centre = marked and t.get("oneway") != "yes" and t.get("name") != "Benderstraße"
    cycle = t.get("cycleway:" + sides[1]) == "lane"
    paint = 1 if centre else 2 if cycle else 0
    return [total - right, right, *map(sidewalk, sides), paint]


def sections(route, ways, drives, rails):
    """Map successive OSM starts onto the line, resolving close return branches in order."""
    rows = []
    for wid in WAYS:
        point, data = ways[abs(wid)]
        s = route.locate(point)
        if rows and s > rows[-1][0] + 2500:
            # The junction at Ernst-Poensgen-Allee is passed again on the way home.
            start = np.searchsorted(route.station, rows[-1][0])
            sample = route.loop[start : start + 50, :2]
            s = round(route.station[start + np.argmin(np.linalg.norm(sample - point.coords[0], axis=1))])
        rows.append([max(s, rows[-1][0]) if rows else 0, *data])
    # Round off changes in width. Lower the kerb where a road or tramway cuts through it.
    s = np.arange(round(route.station[-1]))
    a = np.array(rows)
    bands = a[np.searchsorted(a[:, 0], s, side="right") - 1, 1:].copy()
    mouths = geo.STRtree(drives)
    for i, side in enumerate((-1, 1)):
        bands[:, i] = np.rint(gaussian_filter1d(bands[:, i].astype(float), 4, mode="wrap"))
        probe = geo.points(route.offset(s, side * (bands[:, i] / 10 + 0.9)))
        hit = np.unique(mouths.query(probe, predicate="dwithin", distance=0.8)[0])
        bands[hit, i + 2] = -1
    lower_crossings(route, bands, rails)
    changes = np.r_[0, np.flatnonzero(np.any(np.diff(bands, axis=0), axis=1)) + 1]
    return np.column_stack([changes, bands[changes]]).tolist()


def lower_crossings(route, bands, rails):
    # Reserve both rail heads (half gauge plus groove) and the space between.
    # Sample the width of the raised pavement, then allow for the 1.75 m road panels.
    tracks = geo.STRtree([geo.LineString(coords(row)) for row in rails])
    for i, side in enumerate((-1, 1)):
        s = np.flatnonzero(bands[:, i + 2] > 0)
        inner = bands[s, i] / 10
        outer = inner + bands[s, i + 2] / 10
        across = geo.linestrings(np.stack([route.offset(s, side * r) for r in (inner, outer)], axis=1))
        hit = s[tracks.query(across, predicate="dwithin", distance=0.95)[0]]
        for k in (-1, 0, 1):
            bands[(hit + k) % len(bands), i + 2] = -1


def polygons(shape):
    for part in geo.get_parts(geo.make_valid(shape)):
        if part.geom_type == "Polygon" and part.area > 1:
            yield part


def collect(cache, route, sites):
    ways, lines, nodes, lots, margins = {}, [], [], [], []
    roadways, rails, gardens, garages, hedge, extra = [], [], [], [], [], []
    by_id = {abs(w): w for w in WAYS}
    roads = route.line.buffer(102)
    near = route.line.buffer(38)
    streets = {tuple(row[1:]): i for i, row in enumerate(sites["streets"])}
    for t, shape, obj in survey(cache, route):
        if obj is None:
            if near.contains(shape):
                nodes.append((t, shape))
            continue
        if obj.id in by_id:
            wid = by_id[obj.id]
            first = CLIPS[wid][0] if wid in CLIPS else obj.nodes[-1 if wid < 0 else 0].ref
            idx = next(i for i, n in enumerate(obj.nodes) if n.ref == first)
            ways[obj.id] = (geo.Point(shape.coords[idx]), profile(t, wid < 0))
        if t.get("bridge") or t.get("tunnel") or t.get("layer", "0") != "0":
            continue
        road = t.get("highway")
        if t.get("railway") in ("tram", "light_rail") and t.get("gauge") == "1435":
            for part in geo.get_parts(shape.intersection(near)):
                if part.length > 1:
                    rails.append(quantize(part.simplify(0.08).coords))
        if road in ROADS or road in ("primary_link", "secondary_link", "tertiary_link"):
            if t.get("area") != "yes" and road not in ("footway", "path", "pedestrian", "cycleway", "track"):
                w = min(16, max(2.5, width(t)))
                lines.append((shape, w, t))
                if obj.id not in by_id:
                    for part in geo.get_parts(shape.intersection(roads)):
                        if part.length < 1:
                            continue
                        roadways.append(part.buffer(w / 2))
                        points = quantize(part.simplify(0.55).coords)
                        idx = streets.get(tuple(points))
                        lanes = (
                            int(t["lanes"]) if t.get("lanes", "").isdigit() and t.get("oneway") == "yes" else 0
                        )
                        if idx is None:
                            extra.append([round(w * 10), lanes, *points])
                        elif w != sites["streets"][idx][0] or lanes > 1:
                            margins.append([idx, round(w * 10), lanes])
        if not near.intersects(shape):
            continue
        if t.get("barrier") == "hedge":
            for part in geo.get_parts(shape.intersection(near)):
                if part.length > 2 and part.distance(route.line) > 5.6:
                    hedge.append(quantize(part.simplify(0.25).coords))
        if not shape.is_ring:
            continue
        poly = geo.Polygon(shape)
        if t.get("building") in ("garage", "garages") and poly.area > 12 and poly.distance(route.line) > 6:
            garages.append(poly)
        elif t.get("amenity") in ("parking", "parking_space") and t.get("parking") in (
            "surface",
            "street_side",
        ):
            lots.append(poly)
        elif (
            t.get("area:highway") == "traffic_island"
            or t.get("landuse") in ("grass", "flowerbed")
            or t.get("natural") == "scrub"
        ):
            gardens.append((1 if t.get("area:highway") else 2, poly))
        elif road == "pedestrian" and t.get("area") == "yes":
            gardens.append((3, poly))
    data = dict(
        sections=sections(route, ways, roadways, rails), rails=rails, widths=margins, links=extra, hedges=hedge
    )
    return data, lines, nodes, lots, gardens, garages, roadways


def land(data, route, sites, gardens, lots, garages, relief, photo):
    """Keep actual small roofs, not an infill rule based on distance between houses."""
    houses = [geo.Polygon(coords(row[2:])) for row in sites["buildings"]]
    blocks = geo.STRtree(houses)
    small = []
    for shape in garages:
        if len(blocks.query(shape, "overlaps")) or len(blocks.query(shape, "within")):
            continue
        inside = shape.buffer(-0.45)
        if inside.is_empty:
            continue
        xy = geo.get_coordinates(inside)
        dz = photo.surface(xy) - relief(xy)
        h = np.median(dz)
        if 2 < h < 4.5:
            small.append([round(h * 10), *quantize(shape.simplify(0.16).exterior.coords[:-1])])
            houses.append(shape)
    data["garages"] = small
    # The 16 m terrain cells mix up narrow front gardens and paving. Measure
    # their depth up to the nearest street wall, colour from the DOP within.
    blocks = geo.STRtree(houses)
    s = np.arange(0, route.station[-1] - 3, 3) + 1.5
    patches = []
    for side in (-1, 1):
        p = route.offset(s, side * 3.8)
        q = route.offset(s, side * 16)
        ray = geo.linestrings(np.stack([p, q], axis=1))
        i, j = blocks.query(ray, "intersects")
        depth = np.full(len(p), 20.0)
        np.minimum.at(depth, i, geo.distance(geo.points(p[i]), geo.intersection(ray[i], blocks.geometries[j])))
        for k in np.flatnonzero((depth > 0.6) & (depth < 12.2)):
            sample = route.offset(s[k], side * (3.8 + np.arange(0.3, depth[k], 0.6)))
            rgb = photo.rgb[photo.pixels(sample)].astype(float)
            r, g, b = np.median(rgb, axis=0)
            if not g or np.ptp(relief(sample)) > 1.4:
                continue
            green = int(g > r + 3 and g > b + 4)
            end = int(4.5 + depth[k])
            start = int(s[k] - 1.5)
            if patches and patches[-1][1] == start and patches[-1][2:] == [side, end, green]:
                patches[-1][1] += 3
            else:
                patches.append([start, start + 3, side, end, green])
    data["yards"] = patches
    data["plots"] = []
    band = route.line.buffer(32).difference(route.line.buffer(4.8))
    for kind, poly in gardens + [(0, lot) for lot in lots]:
        for part in polygons(poly.intersection(band)):
            simple = geo.set_precision(part.simplify(0.28), 0.1)
            for piece in polygons(simple):
                if not piece.interiors:
                    data["plots"].append([kind, *quantize(piece.exterior.coords[:-1])])
    return houses


def vector(line, d):
    a, b = line.interpolate(max(0, d - 1)), line.interpolate(d + 1)
    v = np.subtract(b.coords[0], a.coords[0])
    return v / np.linalg.norm(v)


def rectangle(p, v, half, radius):
    return geo.LineString([p - half * v, p + half * v]).buffer(radius, cap_style="flat")


def populate(data, route, sites, lines, nodes, lots, houses, drives, relief):
    """Space is reserved for whole vehicles, swept walks and the old props, not just centres."""
    trees = geo.points(coords(np.array(read("wood")["trees"])[:, :2]))
    # A crown maximum can fall over a garage roof. Keep the existing tree
    # and reserve the lot, but do not draw a roof through its trunk.
    wood = geo.STRtree(trees)
    data["garages"] = [
        row
        for row in data["garages"]
        if not len(wood.query(geo.Polygon(coords(row[1:])), "dwithin", distance=0.35))
    ]
    walks = [geo.LineString(coords(row)) for row in sites["walks"]]
    paths = [geo.LineString(coords(row[1:])) for row in sites["streets"] if row[0] == 2]
    rails = [geo.LineString(coords(row)).buffer(1.7) for row in data["rails"]]
    hedges = [geo.LineString(coords(row)).buffer(0.6) for row in data["hedges"]]
    fixtures = [
        geo.Point(route.offset(s, r / 10)).buffer(radius)
        for rows, radius in [(read("lights")["lamps"], 0.15), (sites["shelters"], 2.1)]
        for s, r in rows
    ]
    fixtures += [geo.Point(x / 10, z / 10).buffer(1.05) for x, z, _ in sites["benches"] + sites["stops"]]
    fixed = geo.STRtree(
        [*houses, *fixtures, *trees, *rails, *hedges, *drives, *[walk.buffer(1.1) for walk in walks]]
    )
    busy = []

    def free(shape, gap):
        return not len(fixed.query(shape, predicate="dwithin", distance=gap)) and not any(
            geo.dwithin(shape, other, gap) for other in busy
        )

    roads = geo.STRtree([row[0] for row in lines])
    crossings, furniture, signals = [], [], []
    for t, point in nodes:
        s = route.locate(point)
        dist = route.line.distance(point)
        if t.get("highway") == "crossing":
            zebra = t.get("crossing_ref") == "zebra"
            if dist < 2.1 and (
                zebra or t.get("crossing:markings") == "dashes" and t.get("crossing") != "unmarked"
            ):
                crossings.append([s, int(zebra)])
            continue
        kind = {"waste_basket": 1, "post_box": 2, "bicycle_parking": 3}.get(t.get("amenity"), 0)
        if t.get("highway") == "traffic_signals":
            # Signal nodes lie in a lane. Place the mast outside the road on
            # the same approach, omitting occupied corners and close duplicates.
            line, w, tags = lines[roads.nearest(point)]
            d = line.project(point)
            if line.distance(point) > 1 or w < 4:
                continue
            v = vector(line, d)
            for side in (1, -1):
                q = np.array(point.coords[0]) + side * (w / 2 + 0.85) * v[::-1] * [-1, 1]
                pos = geo.Point(q)
                if route.line.distance(pos) < 5.2 or not free(pos, 0.46):
                    continue
                if any(pos.distance(p) < 6 for p in signals):
                    continue
                signals.append(pos)
                busy.append(pos.buffer(0.32))
                facing = v if side == 1 or tags.get("oneway") == "yes" else -v
                furniture.append([4, *quantize(q), round(float(np.arctan2(*facing)), 3)])
                break
            continue
        radius = (0.13, 0.3, 0.36, 1.15)[kind]
        if dist < 5.25 + radius or dist > 26 or not free(point, radius + 0.15):
            continue
        busy.append(point.buffer(radius))
        direction = route.tangent(s)
        facing = -1 if np.dot(point.coords[0] - route.at(s), direction[::-1] * [-1, 1]) < 0 else 1
        yaw = np.arctan2(-direction[1], direction[0]) + (np.pi if facing < 0 else 0)
        furniture.append([kind, *quantize(point.coords), round(float(yaw), 3)])
    data["furniture"] = furniture
    data["crossings"] = sorted(crossings)
    # Reserve two places beside a mapped stop, outside the shelter and its glazing.
    waiting = []
    for x, z, yaw in sites["stops"]:
        for u in (-2.45, 2.45):
            pt = geo.Point(x / 10 + u * np.cos(yaw), z / 10 - u * np.sin(yaw))
            if route.line.distance(pt) > 6 and free(pt, 0.86):
                waiting.append([*quantize(pt.coords), yaw])
                busy.append(pt.buffer(0.84))
    data["waiting"] = waiting

    foot = geo.STRtree(paths)
    cars = []
    rng = np.random.default_rng(7053)

    def park(p, v, lot=None):
        p = np.round(p, 1)
        rect = rectangle(p, v, 2.55, 1.18)
        if lot is not None and not lot.covers(rect):
            return
        if not 4.85 < route.line.distance(rect) < 23 or not free(rect, 0.25):
            return
        if len(foot.query(rect, "intersects")):
            return
        h = relief(geo.get_coordinates(rect)[:4])
        if np.ptp(h) > 0.43 or abs(h[0] - h[1] + h[2] - h[3]) > 0.15:
            return
        cars.append([*quantize(p), round(float(np.arctan2(-v[0], -v[1])), 3)])
        busy.append(rect)

    for line, w, t in lines:
        for sign, side in ((-1, "left"), (1, "right")):

            def tag(key):
                return t.get("parking:" + side + key, t.get("parking:both" + key))

            if tag("") not in ("street_side", "on_kerb", "yes") or tag(":orientation") != "parallel":
                continue
            for d in np.arange(5, line.length - 4, 6.5):
                if rng.random() > 0.63:
                    continue
                v = vector(line, d)
                p = line.interpolate(d).coords[0] + sign * max(w / 2 + 1.65, 6.95) * v[::-1] * [-1, 1]
                park(p, sign * v)
    for lot in lots:
        # Keep a central aisle. An unmarked plot does not tell us exact bays.
        ring = lot.minimum_rotated_rectangle.exterior
        u = np.diff(geo.get_coordinates(ring), axis=0)
        v = u[np.argmax(np.linalg.norm(u, axis=1))]
        v /= np.linalg.norm(v)
        across = v[::-1] * [-1, 1]
        corners = geo.get_coordinates(ring)
        low, high = min(corners @ v), max(corners @ v)
        for side in (-1, 1):
            edge = max(corners @ (across * side)) - 2.85
            for d in np.arange(low + 1.6, high - 1.3, 2.95):
                if rng.random() < 0.53:
                    park(v * d + across * edge * side, -side * across, lot)
    data["cars"] = cars
    extra = []
    for path in sorted(paths, key=lambda a: -a.length):
        if path.length < 17 or path.distance(route.line) > 27:
            continue
        pts = geo.line_interpolate_point(path, np.arange(1, path.length - 1, 1))
        keep = (geo.distance(pts, route.line) > 6.3) & (geo.distance(pts, route.line) < 31)
        keep[fixed.query(pts, "dwithin", distance=1.5)[0]] = False
        for seq in np.split(np.flatnonzero(keep), np.where(np.diff(np.flatnonzero(keep)) > 1)[0] + 1):
            if len(seq) < 15:
                continue
            trip = geo.LineString(pts[seq]).simplify(0.12)
            if not free(trip, 1.25) or any(trip.distance(other) < 55 for other in walks):
                continue
            if np.max(abs(np.diff(relief(geo.get_coordinates(pts[seq]))))) > 0.14:
                continue
            walks.append(trip)
            extra.append(quantize(trip.coords))
    data["walks"] = extra


def build(cache, check):
    route, sites = Route(), read("sites")
    data, lines, nodes, lots, gardens, garages, drives = collect(cache, route, sites)
    relief = Relief(cache)
    houses = land(data, route, sites, gardens, lots, garages, relief, Imagery(cache, relief))
    populate(data, route, sites, lines, nodes, lots, houses, drives, relief)
    print({k: len(v) for k, v in data.items()})
    out = DEST / "streets.json"
    text = json.dumps({"source": route.credit, **data}, ensure_ascii=False, separators=(",", ":"))
    text = text.replace("],[", "],\n[") + "\n"
    if check:
        if out.read_text() != text:
            raise SystemExit("Street survey changed. Check clearance, parking and walks.")
    else:
        out.write_text(text)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("cache", type=Path)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    build(args.cache, args.check)
