"""OSM way order, cycle access in the direction ridden and changes of surface."""

import osmium as osm

from survey import project

ROADS = {
    "cycleway", "path", "track", "footway", "pedestrian", "service", "unclassified",
    "residential", "living_street", "tertiary", "secondary",
}
RESTRICTED = {"no", "private", "customers", "delivery", "destination", "permit", "agricultural", "forestry"}
CYCLE_ACCESS = {"yes", "designated", "permissive"}
PAVING = {"paving_stones", "sett", "cobblestone"}
GRAVEL = {"gravel", "fine_gravel", "compacted", "ground", "dirt"}
ASPHALT = {"asphalt", "concrete", "paved", "concrete:plates", None}


def allowed(tags, reverse):
    road = tags.get("highway")
    if road not in ROADS or tags.get("area") == "yes" or tags.get("service") == "driveway":
        return False
    bike = tags.get("bicycle:backward" if reverse else "bicycle:forward", tags.get("bicycle"))
    if bike is not None and bike not in CYCLE_ACCESS:
        return False
    public = tags.get("vehicle", tags.get("access")) not in RESTRICTED
    foot_only = road in ("pedestrian", "footway") or tags.get("foot") == "designated"
    if (not public or foot_only) and bike not in CYCLE_ACCESS:
        return False
    default = "yes" if tags.get("junction") == "roundabout" else "no"
    one = tags.get("oneway:bicycle", tags.get("oneway", default))
    if one not in ("no", "0", "false", "-1", "yes", "true", "1"):
        return False
    return one not in (("yes", "1", "true") if reverse else ("-1",))


def itinerary(cache, ways, clips):
    """Negative IDs go against node order. Clip only at actual shared nodes."""
    reader = osm.FileProcessor(cache / "stadt-261227.osm.pbf").with_locations("sparse_mem_array")
    selected = {}
    for w in reader.with_filter(osm.filter.EntityFilter(osm.osm.WAY)).with_filter(
        osm.filter.IdFilter(list(map(abs, ways)))
    ):
        selected[w.id] = dict(w.tags), [(n.ref, *project(n.lon, n.lat)) for n in w.nodes]
    vertices, surfaces, decks = [], [], []
    for wid in ways:
        tags, points = selected[abs(wid)]
        if not allowed(tags, wid < 0):
            raise ValueError(f"Check access or orientation on {wid}")
        if wid < 0:
            points = points[::-1]
        if wid in clips:
            a, b = clips[wid]
            ids = [point[0] for point in points]
            # At Gerricusplatz the mapped way contains a complete circuit of
            # the square. Take the short edge between the two shared nodes.
            first, last = min(
                ((i, j) for i, n in enumerate(ids) if n == a for j, m in enumerate(ids) if m == b and j > i),
                key=lambda pair: pair[1] - pair[0],
            )
            points = points[first : last + 1]
        if len(points) < 2 or (vertices and vertices[-1] != points[0]):
            raise ValueError(f"Disconnected way {wid}")
        a, b = points[0][0], points[-1][0]
        if tags.get("bridge") not in (None, "no"):
            if decks and decks[-1][1] == a:
                decks[-1][1] = b
            else:
                decks.append([a, b])
        surface = tags.get("surface")
        if surface not in ASPHALT | PAVING | GRAVEL:
            raise ValueError(f"Unexpected surface on {wid}: {surface}")
        kind = 2 if surface in GRAVEL else int(surface in PAVING)
        if not surfaces or surfaces[-1][1] != kind:
            surfaces.append((a, kind))
        vertices.extend(points[bool(vertices) :])
    if vertices.pop() != vertices[0] or len({p[0] for p in vertices}) != len(vertices):
        raise ValueError("The ways must form one simple closed loop")
    return vertices, surfaces, decks
