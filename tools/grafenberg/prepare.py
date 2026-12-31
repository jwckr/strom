# /// script
# requires-python = ">=3.12"
# dependencies = ["osmium==4.4.0"]
# ///
"""Download survey tiles and prepare a Düsseldorf city extract for the map and terrain."""

import argparse
import hashlib
import re
import time
import subprocess
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import urlencode

import osmium as osm

OSM = "https://download.geofabrik.de/europe/germany/nordrhein-westfalen/duesseldorf-regbez/duesseldorf-regbez-261227.osm.pbf"
HEIGHTS = "https://www.opengeodata.nrw.de/produkte/geobasis/hm/"
SOURCES = Path(__file__).with_name("sources.sha256")


def verify(file, expected):
    with file.open("rb") as stream:
        actual = hashlib.file_digest(stream, "sha256").hexdigest()
    if actual != expected:
        raise ValueError(f"{file.name}: expected SHA-256 {expected}, found {actual}")


def fetch(url, dest, expected, *, compressed=False):
    if dest.exists():
        verify(dest, expected)
        return
    with TemporaryDirectory(dir=dest.parent) as temp:
        part = Path(temp) / dest.name
        cmd = ["curl", "-fsSL", "--retry", "3", "--retry-all-errors"]
        if compressed:
            time.sleep(1.25)
            cmd.append("--compressed")
        subprocess.run([*cmd, "-o", part, url], check=True)
        verify(part, expected)
        part.rename(dest)


def orthophoto(name):
    """One metre per pixel, in the same kilometre grid as DGM1 and DOM1."""
    _, east, north, _ = name.split("_")
    e, n = int(east), int(north)
    params = {
        "service": "WMS",
        "version": "1.1.1",
        "request": "GetMap",
        "layers": "nw_dop_rgb",
        "styles": "",
        "srs": "EPSG:25832",
        "bbox": ",".join(str(k * 1000) for k in (e, n, e + 1, n + 1)),
        "width": 1000,
        "height": 1000,
        "format": "image/jpeg",
    }
    return "https://www.wms.nrw.de/geobasis/wms_nw_dop?" + urlencode(params)


def clip(source, target):
    """Retain complete ways and multipolygons. Some rings have no tags of their own."""
    west, south, east, north = 6.71, 51.18, 6.96, 51.32
    reader = osm.FileProcessor(source).with_locations("sparse_mem_array")
    print("OSM", reader.header.get("osmosis_replication_timestamp"), flush=True)
    tags = osm.filter.KeyFilter("natural", "amenity", "highway", "railway", "tourism", "barrier", "place")
    tags.enable_for(osm.osm.NODE)
    ways = set()
    with osm.BackReferenceWriter(target, source) as writer:
        for obj in reader.with_filter(tags):
            if obj.is_node():
                if west < obj.lon < east and south < obj.lat < north:
                    writer.add(obj)
            elif obj.is_way():
                if any(west < n.lon < east and south < n.lat < north for n in obj.nodes):
                    ways.add(obj.id)
                    writer.add(obj)
            elif obj.tags.get("type") in ("multipolygon", "restriction") and any(
                m.type == "w" and m.ref in ways for m in obj.members
            ):
                writer.add(obj)


def buildings(folder):
    """Same LoD2 data source as tools/twin. A checksum covers each decoded file."""
    manifest = Path(__file__).with_name("twin.sha256")
    # Keep the downloader independent of the 3D bake toolchain.
    base = "https://duesseldorf.virtualcitymap.de/public/datasource-data/31cdc36b-6110-42c5-98c3-150940c98b7a/"

    def tile(line):
        expected, name = line.split()
        if not re.fullmatch(r"twin/(tileset[.]json|[0-9]+/[0-9]+/[0-9]+[.](json|glb))", name):
            raise ValueError(f"Unexpected city tile: {name}")
        dest = folder / name
        dest.parent.mkdir(parents=True, exist_ok=True)
        fetch(base + name.removeprefix("twin/"), dest, expected, compressed=True)

    with ThreadPoolExecutor(2) as pool:
        list(pool.map(tile, manifest.read_text().splitlines()))


def prepare(folder):
    folder.mkdir(parents=True, exist_ok=True)
    pins = {name: sha for sha, name in (line.split() for line in SOURCES.read_text().splitlines())}
    source = folder / "duesseldorf.osm.pbf"
    fetch(OSM, source, pins.pop(source.name))
    # Name derived files after the source version. Never replace a raw download.
    target = folder / "stadt-261227.osm.pbf"
    if not target.exists():
        with TemporaryDirectory(dir=folder) as temp:
            part = Path(temp) / target.name
            clip(source, part)
            part.rename(target)

    def tile(name):
        product, file = name.split("/")
        if product == "dop" and file.startswith("dop_"):
            url = orthophoto(file)
        elif product in ("dgm", "dom") and file.startswith(product + "1_32_"):
            layer = product + "1_tiff"
            url = f"{HEIGHTS}{layer}/{layer}/{file}"
        else:
            raise ValueError(name)
        (folder / product).mkdir(exist_ok=True)
        fetch(url, folder / name, pins[name])

    with ThreadPoolExecutor(2) as pool:
        list(pool.map(tile, pins))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("cache", type=Path)
    parser.add_argument("--twin", action="store_true", help="also load the optional, textured 3D model")
    args = parser.parse_args()
    prepare(args.cache)
    if args.twin:
        buildings(args.cache)
