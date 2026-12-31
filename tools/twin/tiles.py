"""Small, intentionally dataset-specific reader for Düsseldorf's LoD2 GLBs."""
from dataclasses import dataclass
from io import BytesIO
import json
from pathlib import Path
import posixpath
import re
import struct
import subprocess
import time

import numpy as np
from PIL import Image
from pyproj import Transformer
from shapely import MultiLineString, box

SOURCE = "https://duesseldorf.virtualcitymap.de/public/datasource-data/31cdc36b-6110-42c5-98c3-150940c98b7a/"
VERSION = "307309404745"
ECEF = Transformer.from_crs(4978, 4979, always_xy=True)
# Selection lines in simulator metres. Neither the river nor the course is exported.
FRONTS = MultiLineString([
    [(105, 88), (78, 144), (75, 235), (98, 268), (148, 296), (167, 346),
     (166, 404), (123, 413), (94, 376), (63, 421), (51, 484), (31, 550),
     (1, 620), (-18, 668), (-65, 791), (-109, 891), (-146, 990),
     (-121, 1052), (-190, 1104)],
    [(-580, -439), (-553, -326), (-552, -219), (-554, 31), (-570, 93),
     (-609, 171), (-666, 247), (-738, 314), (-788, 333), (-867, 325)],
])
REGION = FRONTS.buffer(28)


class Cache:
    def __init__(self, path: Path, offline: bool):
        self.path = path
        self.offline = offline

    def read(self, uri):
        if not re.fullmatch(r"[0-9]+/[0-9]+/[0-9]+[.](json|glb)", uri) and uri != 'tileset.json':
            raise ValueError(f'Unexpected tile URI {uri}')
        target = self.path / uri
        if not target.is_file():
            if self.offline:
                raise FileNotFoundError(target)
            target.parent.mkdir(parents=True, exist_ok=True)
            partial = target.with_suffix('.partial')
            print('Fetching', uri, flush=True)
            time.sleep(1.25)
            subprocess.run(['curl', '--compressed', '-fsS', '--max-time', '90',
                            '-o', str(partial), SOURCE + uri], check=True)
            partial.replace(target)
        return target.read_bytes()

    def leaves(self, uri='tileset.json', origin=np.zeros(3), *, bounds=REGION):
        if uri.endswith('.glb'):
            yield uri, origin
            return
        tree = json.loads(self.read(uri))
        if tree['asset']['tilesetVersion'] != VERSION:
            raise ValueError('New tileset version. Inspect the new schema in a fresh cache.')

        def walk(node, xyz):
            w, s, e, n = np.degrees(node['boundingVolume']['region'][:4])
            region = box((w-6.77)*69700, (51.23-n)*111250, (e-6.77)*69700, (51.23-s)*111250)
            if not bounds.intersects(region):
                return
            if 'transform' in node:
                matrix = np.array(node['transform']).reshape(4, 4).T
                if not np.array_equal(matrix[:, :3], np.eye(4)[:, :3]):
                    raise ValueError('Expected translation-only tiles')
                xyz = xyz + matrix[:3, 3]
            if node.get('children'):
                for child in node['children']:
                    yield from walk(child, xyz)
            elif 'content' in node:
                path = posixpath.normpath(posixpath.join(posixpath.dirname(uri), node['content']['uri']))
                yield from self.leaves(path, xyz, bounds=bounds)

        yield from walk(tree['root'], origin)


@dataclass
class Surface:
    xyz: np.ndarray  # non-indexed triangle vertices, Y up
    uv: np.ndarray   # original image pixels, origin top left
    image: Image.Image


def buildings(data, origin):
    magic, version, length, size, kind = struct.unpack_from('<4sIII4s', data)
    if (magic, version, length, kind) != (b'glTF', 2, len(data), b'JSON'):
        raise ValueError('Expected GLB 2.0')
    doc = json.loads(data[20:20+size])
    if len(doc['meshes']) != 1 or doc['nodes'][0]['matrix'] != np.eye(4).ravel().tolist():
        raise ValueError('Unexpected GLB node transform')

    def buffer(index):
        view = doc['bufferViews'][index]
        start = 28 + size + view['byteOffset']
        return memoryview(data)[start:start+view['byteLength']]

    def attr(index):
        a = doc['accessors'][index]
        view = a['bufferView']
        if a['componentType'] != 5126:
            raise ValueError('Expected float32 attributes')
        cols = {'VEC3': 3, 'VEC2': 2, 'SCALAR': 1}[a['type']]
        return np.ndarray((a['count'], cols), dtype='<f4', buffer=buffer(view),
                          offset=a['byteOffset'], strides=(doc['bufferViews'][view]['byteStride'], 4))

    parts = {}
    for primitive in doc['meshes'][0]['primitives']:
        if 'indices' in primitive or primitive['mode'] != 4:
            raise ValueError('Expected unindexed triangles')
        a = primitive['attributes']
        if 'TEXCOORD_0' not in a:
            continue  # underside / special untextured landmark materials
        texture = doc['materials'][primitive['material']]['pbrMetallicRoughness']['baseColorTexture']
        image = doc['images'][doc['textures'][texture['index']]['source']]
        photo = Image.open(BytesIO(buffer(image['bufferView'])))
        uv = attr(a['TEXCOORD_0']) * np.array(photo.size)
        # 3D Tiles applies glTF's Y-up to Z-up rotation BEFORE the tile translation.
        x, y, z = attr(a['POSITION']).astype(np.float64).T
        lon, lat, h = ECEF.transform(origin[0]+x, origin[1]-z, origin[2]+y)
        xyz = np.column_stack(((lon-6.77)*69700, h-27.7, (51.23-lat)*111250))
        ids = attr(a['_FEATURE_ID_0'])[:, 0]
        if not np.all(ids.reshape(-1, 3) == ids[::3, None]):
            raise ValueError('Mixed feature triangle')
        for feature in np.unique(ids):
            mask = ids == feature
            parts.setdefault(feature, []).append(Surface(xyz[mask], uv[mask], photo))
    yield from parts.values()
