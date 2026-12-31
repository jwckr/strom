"""Reproject and pack the local LoD2 riverfront into one Three.js asset."""
import argparse
from collections import defaultdict
from dataclasses import dataclass
from io import BytesIO
from pathlib import Path
import struct

import numpy as np
from PIL import Image, ImageDraw, ImageFilter
from scipy.ndimage import distance_transform_edt, uniform_filter
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components

from selection import select
from tiles import Cache, Surface

SIZE = 4096
PAD = 4
HOME = Path.home() / '.cache'


@dataclass
class Patch:
    surface: Surface
    chunk: tuple[bool, int]
    left: int
    top: int
    width: int
    height: int
    priority: float
    floor: float


def patches(surface, chunk, floor):
    # Join triangles that share both a projected point and a texture coordinate.
    _, ids = np.unique(np.column_stack([surface.xyz, surface.uv]), axis=0, return_inverse=True)
    links = coo_matrix((np.ones(len(ids)), (ids, np.roll(ids.reshape(-1, 3), 1, axis=1).ravel())))
    count, labels = connected_components(links, directed=False)
    for k in range(count):
        mask = labels[ids] == k
        xyz = surface.xyz[mask]
        uv = surface.uv[mask]
        left, top = np.floor(uv.min(0)).astype(int)
        w, h = np.maximum(1, np.ceil(uv.max(0)).astype(int) - [left, top])
        faces = xyz.reshape(-1, 3, 3)
        normal = np.cross(faces[:, 1]-faces[:, 0], faces[:, 2]-faces[:, 0]).sum(0)
        normal /= max(1e-8, np.linalg.norm(normal))
        x, _, z = xyz.mean(0)
        if x < -400:
            view = (1, 0, np.clip(z / 320, -.2, 1))
        else:
            view = (-1, 0, np.clip((550-z) / 850, -.6, .2))
        front = np.dot(view, normal) / np.linalg.norm(view)
        weight = .29 if front < -.35 else .53 if front < .28 else 1.5
        if abs(normal[1]) > .4:
            weight = .46
        yield Patch(Surface(xyz, uv, surface.image), chunk, left, top, w, h, weight, floor)


def pack(items):
    # First-fit decreasing height shelves with a fixed gutter, also at mip boundaries.
    def layout(scale):
        widths, heights = np.maximum(1, np.rint(dimensions * np.minimum(1, weights * scale))).astype(int).T
        shelves = []
        end = 0
        result = []
        for i in np.argsort(-heights, kind='stable'):
            w, h = int(widths[i]), int(heights[i])
            if w + 2*PAD > SIZE:
                return None
            for shelf in shelves:
                if shelf[0] + w + 2*PAD <= SIZE:
                    break
            else:
                shelf = [0, end]
                shelves.append(shelf)
                end += h + 2*PAD
                if end > SIZE:
                    return None
            result.append((items[i], shelf[0], shelf[1], w, h))
            shelf[0] += w + 2*PAD
        return result

    dimensions = np.array([(p.width, p.height) for p in items])
    weights = np.array([[p.priority] for p in items])
    lo, hi = 0., 2.
    for _ in range(12):
        mid = (lo + hi) / 2
        if layout(mid) is None:
            hi = mid
        else:
            lo = mid
    if not lo:
        raise ValueError('Texture atlas overflow')
    print(f'{len(items)} UV islands, packing scale {lo:.3f}', flush=True)
    return layout(lo)


def balance(image):
    # Oblique imagery contains deep shadows. Lift broad dark areas, preserve
    # local contrast and protect bright plaster before applying scene lighting.
    rgb = np.asarray(image).astype(np.float32)
    # A local variance filter damps the noise amplified in underexposed walls
    # while retaining edges of frames and masonry.
    luminance = np.asarray(image.convert('L')).astype(np.float32)[:, :, None]
    mean = uniform_filter(luminance, (3, 3, 1))
    variance = np.maximum(0, uniform_filter(luminance**2, (3, 3, 1)) - mean**2)
    strength = 88 / (variance + 88)
    rgb += strength * (uniform_filter(rgb, (3, 3, 1)) - rgb)
    luminance += strength * (mean - luminance)
    light = image.convert('L').filter(ImageFilter.GaussianBlur(radius=19))
    local = np.asarray(light).astype(np.float32)[:, :, None]
    gain = np.clip((159 - local) * .57, 0, local * .82)
    correction = gain * np.clip(luminance/(local+1), .25, 1.65)
    rgb += correction * np.clip((255-rgb)/110, 0, 1)
    rgb += np.array([3, 1, -2]) * np.clip(gain/20, 0, 1)
    image = Image.fromarray(rgb.clip(0, 255).astype('uint8'))
    return image.filter(ImageFilter.UnsharpMask(radius=1.5, percent=60, threshold=4))


def plinths(patch, mapped, base=2.):
    # Continue low wall edges below terrain, with their own bottom texels.
    # This leaves real-world openings, eaves and ridges at their original height.
    if patch.surface.xyz[:, 1].min() > patch.floor + 2:
        return
    xyz = patch.surface.xyz.reshape(-1, 3, 3)
    uv = mapped.reshape(-1, 3, 2)
    for face, coords in zip(xyz, uv):
        for i in range(3):
            j = (i+1) % 3
            a, b = face[i], face[j]
            if max(a[1], b[1]) > patch.floor + 2 or face[i-1, 1] < max(a[1], b[1]) + .5:
                continue
            if np.linalg.norm((a-b)[[0, 2]]) < .15:
                continue
            c, d = a.copy(), b.copy()
            c[1] = d[1] = base
            yield np.column_stack(([b, a, c, b, c, d], coords[[j, i, i, j, i, j]]))


def paint(patch, w, h):
    # The source JPG tightly interleaves slanted projections. Bleed only colours
    # INSIDE each island into its margin so oblique mip filtering avoids neighbours.
    u, v, a, b = patch.left, patch.top, patch.width, patch.height
    image = patch.surface.image.crop((u, v, u+a, v+b))
    local = patch.surface.uv - [u, v]
    mask = Image.new('L', image.size)
    draw = ImageDraw.Draw(mask)
    for tri in local.reshape(-1, 6):
        draw.polygon(tri.tolist(), fill=255)
    inside = np.array(mask.filter(ImageFilter.MinFilter(5 if min(a,b) > 20 else 3))) > 0
    if not inside.any():
        inside = np.array(mask) > 0
    if inside.any() and not inside.all():
        iy, ix = distance_transform_edt(~inside, return_distances=False, return_indices=True)
        image = Image.fromarray(np.asarray(image)[iy, ix])
    image = balance(image)
    image = image.resize((w, h), Image.Resampling.LANCZOS)
    padded = np.pad(np.asarray(image), ((PAD, PAD), (PAD, PAD), (0, 0)), mode='edge')
    return Image.fromarray(padded), local * (w/a, h/b)


def triangles(parts):
    # Test after float32 conversion. Some tiny original triangles collapse there.
    faces = np.concatenate(parts).reshape(-1, 3, 5)
    xyz = faces[:, :, :3].astype('<f4')
    if not np.isfinite(faces).all() or np.any((faces[:, :, 3:] < 0) | (faces[:, :, 3:] > 1)):
        raise ValueError('Invalid vertex or UV')
    normals = np.cross(xyz[:, 1] - xyz[:, 0], xyz[:, 2] - xyz[:, 0])
    return faces[np.linalg.norm(normals, axis=1) > 1e-6].reshape(-1, 5)


def write(path, anchors, mesh, atlas):
    image = BytesIO()
    atlas.save(image, 'WEBP', quality=91, method=4)
    chunks = [triangles(mesh[k]) for k in sorted(mesh)]
    vertices = sum(map(len, chunks))
    gpu = 4 * (4 * SIZE**2 - 1) // 3 + vertices * 28  # RGBA8+mips, position, normal, UV
    if gpu > 100_000_000 or len(chunks) > 15:
        raise ValueError('GPU budget exceeded')
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_suffix('.partial')
    with temp.open('wb') as out:
        out.write(struct.pack('<4sIII', b'TWN1', len(anchors), len(chunks), image.tell()))
        out.write(np.asarray([len(c) for c in chunks], dtype='<u4').tobytes())
        out.write(np.asarray(sorted(anchors), dtype='<i2').tobytes())
        for c in chunks:
            out.write(c[:, :3].astype('<f4').tobytes())
            out.write(np.rint(c[:, 3:]*65535).astype('<u2').tobytes())
        out.write(image.getbuffer())
    if temp.stat().st_size >= 35_000_000:
        raise ValueError('File budget exceeded')
    temp.replace(path)
    print(f'{path}: {path.stat().st_size} bytes, {vertices//3} triangles, '
          f'{len(chunks)} batches, {gpu} GPU bytes')


def promenade_priority(patch):
    """Preserve native river views and give the approach to each corner more texels."""
    if patch.priority == 1.5:
        return 1.7
    xyz = patch.surface.xyz
    x, _, z = xyz.mean(0)
    # Approximate street frontage of the first blocks, in scene coordinates.
    river_wall = np.interp(z, [360, 409, 478, 510, 550, 611, 670, 738, 838],
                             [100, 69, 48, 42, 22, 0, -26, -53, -94])
    if not (345 < z < 873 and -5 < x - river_wall < 11):
        return patch.priority
    a, b, c = xyz.reshape(-1, 3, 3).transpose(1, 0, 2)
    normal = np.cross(b-a, c-a).sum(0)
    nx, ny, nz = normal / max(1e-8, np.linalg.norm(normal))
    if abs(ny) < .42 and nz < -.34 and nx < .6:
        return 1.7
    if .42 < ny < .989 and nx < .4 and nz < .35:
        return 1.08
    return patch.priority


def build(cache, src, path, promenade=False):
    items, anchors = [], set()
    count = 0
    for surfaces, matches, footprint in select(cache, src):
        anchors.update(matches)
        x, z = footprint.centroid.coords[0]
        chunk = (x < -400, int(z // 400))
        floor = min(s.xyz[:, 1].min() for s in surfaces)
        for surface in surfaces:
            items.extend(patches(surface, chunk, floor))
        count += 1
    print(f'{count} buildings replace {len(anchors)} City anchors', flush=True)
    bake(path, anchors, items, promenade)


def bake(path, anchors, items, promenade=False, *, skirt=None):
    if not anchors:
        raise ValueError('No matches')
    atlas = Image.new('RGB', (SIZE, SIZE), (99, 93, 87))
    mesh = defaultdict(list)
    if promenade:
        for patch in items:
            patch.priority = promenade_priority(patch)
    for patch, x, y, w, h in pack(items):
        if promenade and patch.priority == 1.7 and (w, h) != (patch.width, patch.height):
            raise ValueError('Promenade would reduce native facade resolution')
        image, uv = paint(patch, w, h)
        atlas.paste(image, (x, y))
        mapped = (uv + [x+PAD, y+PAD])/SIZE
        mesh[patch.chunk].append(np.column_stack([patch.surface.xyz, mapped]))
        base = patch.floor - skirt if skirt is not None else 2.
        mesh[patch.chunk].extend(plinths(patch, mapped, base))
    write(path, anchors, mesh, atlas)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--cache', type=Path, default=HOME / 'cycling-city/twin')
    parser.add_argument('--src', type=Path, default=Path(__file__).resolve().parents[2] / 'src')
    parser.add_argument('--output', type=Path)
    parser.add_argument('--promenade', action='store_true',
                        help='prioritise corners and roof slopes, write a separate TWN1 in facades/')
    parser.add_argument('--offline', action='store_true')
    args = parser.parse_args()
    folder = 'facades' if args.promenade else 'twin'
    target = args.output or HOME / 'strom-assets' / folder / 'ufer.bin'
    build(Cache(args.cache, args.offline), args.src.resolve(), target, args.promenade)
