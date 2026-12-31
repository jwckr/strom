"""One-metre DOM1 and RGB orthophotos on the same pixel centres as DGM1."""

import warnings

import numpy as np
import rasterio
from rasterio.errors import NotGeoreferencedWarning
from scipy.ndimage import gaussian_filter, maximum_filter
from survey import DATUM, DX, DZ, LAT, LON, project


class Imagery:
    def __init__(self, cache, relief):
        self.utm = relief.utm
        self.left, self.top = relief.left, relief.top
        self.dom = np.full_like(relief.grid, np.nan)
        self.rgb = np.zeros((*relief.grid.shape, 3), dtype=np.uint8)
        self.tiles = []
        for file in sorted((cache / "dom").glob("dom1_32_*_1_nw_*.tif")):
            east, north = map(int, file.stem.split("_")[2:4])
            i, j = self.top - (north + 1) * 1000, east * 1000 - self.left
            block = np.s_[i : i + 1000, j : j + 1000]
            with rasterio.open(file) as src:
                assert src.crs.to_epsg() == 25832
                assert src.bounds.left == east * 1000 and src.bounds.bottom == north * 1000
                self.dom[block] = src.read(1) - DATUM
            (image,) = (cache / "dop").glob(f"dop_{east}_{north}_*.jpg")
            # The WMS response is a plain JPEG. Its bounding box is in the request.
            with warnings.catch_warnings():
                warnings.simplefilter("ignore", NotGeoreferencedWarning)
                with rasterio.open(image) as src:
                    self.rgb[block] = src.read().transpose(1, 2, 0)
            self.tiles.append(block)

    def pixels(self, xz):
        x, z = np.asarray(xz).T
        east, north = self.utm.transform(LON + x / DX, LAT - z / DZ)
        return self.top - 1 - np.floor(north).astype(int), np.floor(east).astype(int) - self.left

    def surface(self, points):
        return self.dom[self.pixels(points)]

    def crowns(self, relief):
        """Maxima of above-ground height, using surface roughness for leafless crowns."""
        for block in self.tiles:
            canopy = gaussian_filter(self.dom[block] - relief.grid[block], 0.9)
            # A local mean suppresses leaf shadows, tiles, green cars and sensor noise.
            r, g, b = self.rgb[block].astype(float).transpose(2, 0, 1)
            green = gaussian_filter(np.minimum(g - r, g - b), 2)
            # A deciduous tree may be bare on the flight date. Its crown rises
            # above its immediate neighbours. Flat roof centres do not.
            peak = (canopy > 4.5) & (canopy - gaussian_filter(canopy, 2.5) > 0.8)
            tree = (green > 2) | (peak & (green > -24) & (g < 155))
            y, x = np.nonzero((maximum_filter(canopy, 7) == canopy) & (canopy > 1.65) & tree)
            lon, lat = self.utm.transform(
                self.left + block[1].start + x + 0.5, self.top - block[0].start - y - 0.5, direction="INVERSE"
            )
            yield np.column_stack((*project(lon, lat), canopy[y, x]))
