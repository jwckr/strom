# /// script
# requires-python = ">=3.12"
# dependencies = ["osmium==4.4.0", "numpy==2.5.5", "scipy==1.18.1", "rasterio==1.5.2", "pyproj==3.8.0", "shapely==2.2.0"]
# ///
"""Street-facing residential entrances, without addresses, names or point-of-interest data."""

import argparse
import json
from pathlib import Path

import numpy as np
import osmium as osm
import shapely as geo
from features import objects
from survey import ROOT, project

DEST = ROOT / 'src/grafenberg/entrances.json'
HOMES = {'yes', 'apartments', 'residential', 'terrace', 'house', 'detached', 'semidetached_house'}


def nodes(cache):
    # The clipped extract omits standalone shop nodes. Read the original
    # Geofabrik download once and retain only locations in the survey area.
    entrances, shops = [], []
    reader = osm.FileProcessor(cache / 'duesseldorf.osm.pbf', osm.osm.NODE)
    for node in reader.with_filter(osm.filter.KeyFilter('entrance', 'shop', 'amenity')):
        if not (6.775 < node.lon < 6.91 and 51.21 < node.lat < 51.30):
            continue
        p = geo.Point(project(node.lon, node.lat))
        if node.tags.get('entrance') in ('yes', 'main', 'staircase', 'home'):
            entrances.append(p)
        if 'shop' in node.tags or node.tags.get('amenity') in (
            'cafe', 'restaurant', 'bar', 'pub', 'bank', 'fast_food', 'pharmacy'
        ):
            shops.append(p)
    return geo.STRtree(entrances), geo.STRtree(shops)


def front(route, shape, doors):
    # Exterior ring counterclockwise. Its right normal points into the street.
    best = None
    coords = geo.orient_polygons(shape.simplify(.36)).exterior.coords
    for a, b in zip(coords, coords[1:]):
        edge = geo.LineString([a, b])
        if edge.length < 2.45:
            continue
        middle = edge.interpolate(.5, normalized=True)
        road = route.interpolate(route.project(middle))
        gap = middle.distance(road)
        if not 4 < gap <= 26:
            continue
        nx, nz = (b[1] - a[1]) / edge.length, (a[0] - b[0]) / edge.length
        facing = ((road.x - middle.x) * nx + (road.y - middle.y) * nz) / gap
        if facing < .60:
            continue
        close = [p for p in doors if edge.distance(p) < .4]
        if doors and not close:
            continue
        point = min(close, key=middle.distance) if close else middle
        score = facing * min(15, edge.length) / gap
        if best is None or score > best[0]:
            best = score, [round(point.x * 10), round(point.y * 10), round(np.degrees(np.arctan2(nz, nx)))]
    return best and best[1]


def build(cache):
    survey = json.loads((ROOT / 'src/grafenberg-course/route.json').read_text())
    line = np.cumsum(survey['deltas'], axis=0)[:, :2] / 1000
    route = geo.LineString(np.vstack([line, line[0]]))
    strip = route.buffer(23)
    geo.prepare(strip)
    entrances, shops = nodes(cache)
    mapped, estimated, residential = [], [], []
    homes, blocks = [], []
    for _, tags, shape in objects(cache):
        if shape.geom_type != 'Polygon' or not strip.intersects(shape):
            continue
        if tags.get('landuse') == 'residential':
            blocks.append(shape)
        if tags.get('building') in HOMES and 43 < shape.area < 5500:
            homes.append((tags, shape))
    zone = geo.STRtree(blocks)
    for tags, shape in homes:
        inferred = tags['building'] == 'yes'
        if inferred and (not zone.query(shape.centroid, predicate='within').size or shape.area > 650):
            continue
        if any(key in tags for key in ('office', 'tourism', 'industrial', 'craft', 'leisure', 'healthcare')):
            continue
        if 'shop' in tags or 'amenity' in tags or shops.query(shape, predicate='dwithin', distance=.25).size:
            continue
        doors = list(entrances.geometries[entrances.query(shape.exterior, predicate='dwithin', distance=.05)])
        point = front(route, shape, doors)
        if point:
            # Keep housing inferred from land use separate from tagged homes.
            group = residential if inferred else estimated
            if doors:
                group = mapped
            group.append(point)
    return dict(source='© OpenStreetMap contributors (ODbL 1.0)', mapped=sorted(mapped),
                estimated=sorted(estimated), residential=sorted(residential))


def encode(data):
    # Keep one local point per line so survey changes stay easy to inspect.
    fields = []
    for key, value in data.items():
        if isinstance(value, list) and value:
            points = ',\n    '.join(map(json.dumps, value))
            encoded = '[\n    ' + points + '\n  ]'
        else:
            encoded = json.dumps(value, ensure_ascii=False)
        fields.append(f'  "{key}": {encoded}')
    return '{\n' + ',\n'.join(fields) + '\n}\n'


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('cache', type=Path)
    parser.add_argument('--out', type=Path, default=DEST)
    args = parser.parse_args()
    data = build(args.cache)
    print(len(data['mapped']), 'mapped,', len(data['estimated']), 'estimated,',
          len(data['residential']), 'residential')
    args.out.write_text(encode(data), encoding="utf-8")
