"""One east/south metre grid for the course, atlas and the 3D landscape."""

from pathlib import Path

import numpy as np
import rasterio
from pyproj import Transformer
from scipy.ndimage import map_coordinates

ROOT = Path(__file__).resolve().parents[2]
LON, LAT, DX, DZ = 6.77, 51.23, 69700, 111250
DATUM = 27.7
BOUNDS = 345, 5676, 354, 5685


def project(lon, lat):
    return (lon - LON) * DX, (LAT - lat) * DZ


class Relief:
    def __init__(self, folder, bounds=BOUNDS):
        self.utm = Transformer.from_crs(4326, 25832, always_xy=True)
        west, south, right, top = bounds
        self.left, self.top = west * 1000, top * 1000
        self.grid = np.empty(((top - south) * 1000, (right - west) * 1000), dtype="float32")
        for east in range(west, right):
            for north in range(south, top):
                (file,) = (folder / "dgm").glob(f"dgm1_32_{east}_{north}_1_nw_*.tif")
                with rasterio.open(file) as tile:
                    assert tile.crs.to_epsg() == 25832
                    assert tile.bounds.left == east * 1000 and tile.bounds.bottom == north * 1000
                    i, j = (top - north - 1) * 1000, (east - west) * 1000
                    self.grid[i : i + 1000, j : j + 1000] = tile.read(1) - DATUM

    def __call__(self, points):
        x, z = points.T
        east, north = self.utm.transform(LON + x / DX, LAT - z / DZ)
        y = map_coordinates(self.grid, [self.top - north - 0.5, east - self.left - 0.5], order=1, cval=np.nan)
        if not np.all(np.isfinite(y) & (y > -100) & (y < 400)):
            raise ValueError("Point outside survey")
        return y.astype(float)
