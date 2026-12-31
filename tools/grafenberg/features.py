"""Read the same OSM footprints for the course audit and the landscape bake."""

import osmium as osm
import shapely as geo
from shapely.affinity import affine_transform

from survey import DX, DZ, LAT, LON, project

AREAS = ("building", "natural", "landuse", "leisure", "aeroway", "waterway", "amenity")
TAGS = (*AREAS, "highway", "railway")


def objects(cache, buildings_only=False):
    """Project complete ways and assembled multipolygons before clipping.

    Keep way and relation identifiers separate. No address or POI text is
    needed in the baked geometry.
    """
    areas = ("building",) if buildings_only else AREAS
    keys = areas if buildings_only else TAGS
    reader = (
        osm.FileProcessor(cache / "stadt-261227.osm.pbf", thread_pool=osm.io.ThreadPool(1))
        .with_locations("sparse_mem_array")
        .with_areas(osm.filter.KeyFilter(*areas))
        .with_filter(osm.filter.KeyFilter(*keys))
    )
    factory = osm.geom.WKBFactory()
    for obj in reader:
        if obj.is_area():
            shape = geo.from_wkb(factory.create_multipolygon(obj))
            # The city extract spans the Rhine as well. Limit the expensive
            # geometry conversion to the area covered by the relief grid.
            w, s, e, n = shape.bounds
            if w > 6.91 or s > 51.30 or e < 6.775 or n < 51.21:
                continue
            local = affine_transform(shape, [DX, 0, 0, -DZ, -LON * DX, LAT * DZ])
            ref = ("w" if obj.from_way() else "r") + str(obj.orig_id())
            for part in local.geoms:
                if part.is_valid and not part.is_empty:
                    yield ref, dict(obj.tags), part
        elif not buildings_only and obj.is_node():
            if obj.tags.get("natural") == "tree" or obj.tags.get("highway") in ("street_lamp", "bus_stop") or obj.tags.get("amenity") == "bench":
                yield "n" + str(obj.id), dict(obj.tags), geo.Point(*project(obj.lon, obj.lat))
        elif not buildings_only and obj.is_way() and len(obj.nodes) >= 2:
            if "highway" in obj.tags or "railway" in obj.tags or "waterway" in obj.tags:
                yield "w" + str(obj.id), dict(obj.tags), geo.LineString([project(n.lon, n.lat) for n in obj.nodes])
