# Data sources for a city

What you need, where to look, and what we know about single regions. How to use it all is in [Adding a city](Adding-a-city.md).

## What to look for

| Data           | Used for                                           | Search terms                                          | Without it                                    |
| -------------- | -------------------------------------------------- | ----------------------------------------------------- | --------------------------------------------- |
| Map data       | Course, streets, shorelines, land use, offline map | OpenStreetMap extract, `.osm.pbf`                     | Nothing works without this                    |
| Terrain model  | Relief and the height profile                      | DTM, DEM, LiDAR bare earth, 1 m grid. In German: DGM1 | Coarser models flatten short climbs and dykes |
| Surface model  | Heights of trees, buildings and bridges            | DSM. In German: DOM1, bDOM                            | Estimate from photos                          |
| Building model | Houses with real roofs                             | CityGML, CityJSON, 3D Tiles, LoD2                     | Footprints from OpenStreetMap                 |
| Aerial images  | Comparison, ground colours, shorelines             | Orthophoto, WMS. In German: DOP                       | Free photos only                              |
| Registers      | Trees, lamps, benches, heritage sites              | Municipal open data portal                            | OpenStreetMap                                 |
| Photos         | Facades, details, colours                          | Wikimedia Commons, the city's press photos            | Site visit with your own camera               |

Extracts of OpenStreetMap are available from [Geofabrik](https://download.geofabrik.de/) for every region in the world. Cut out your area with `osmium extract -s smart`.

For the rest, start with the national mapping agency, the state or region and the city, in that order. In the EU, high-value geodata such as terrain is increasingly free. In Germany, each of the 16 states runs its own portal, and products, formats and licences differ. [GovData](https://www.govdata.de) and [Geoportal.de](https://www.geoportal.de) search across them.

## Licences

Read the licence of every single product, not only that of the portal. Strom is public and may be changed and redistributed by anyone, so a source has to allow that.

| Licence                                                  | Can we use it?                                                         |
| -------------------------------------------------------- | ---------------------------------------------------------------------- |
| Public domain, CC0, DL-DE Zero 2.0                       | Yes. We still name the source                                          |
| CC BY, DL-DE BY 2.0                                      | Yes, with the required credit in the app                               |
| ODbL (OpenStreetMap)                                     | Yes. Data derived from it stays under the ODbL and has to be available |
| CC BY-SA photos                                          | For orientation. Do not turn them into textures, ask first             |
| "Non-commercial", "no derivatives", unclear terms        | No                                                                     |
| Google Maps, Google Earth, Street View, Apple Maps, Bing | No tracing, no measuring, no textures                                  |

A free viewer does not make the data in it free. If the terms are unclear, write to the agency and keep the answer.

## Aerial image of one spot

Many official services offer aerial images through a WMS. This script fetches a square around a point. It is set up for North Rhine-Westphalia. For another region, change the address, layer and coordinate system.

```python
# aerial.py – uv run --with pyproj aerial.py <lat> <lon> [metres] > aerial.jpg
import sys
from urllib.parse import urlencode
from urllib.request import urlopen
from pyproj import Transformer

SERVICE, LAYER, EPSG = "https://www.wms.nrw.de/geobasis/wms_nw_dop", "nw_dop_rgb", 25832

lat, lon = map(float, sys.argv[1:3])
size = float(sys.argv[3]) if len(sys.argv) > 3 else 200
x, y = Transformer.from_crs(4326, EPSG, always_xy=True).transform(lon, lat)
box = [x - size / 2, y - size / 2, x + size / 2, y + size / 2]
query = dict(service="WMS", version="1.1.1", request="GetMap", layers=LAYER, styles="",
             srs=f"EPSG:{EPSG}", bbox=",".join(map(str, box)), width=1600, height=1600,
             format="image/jpeg")
sys.stdout.buffer.write(urlopen(SERVICE + "?" + urlencode(query), timeout=60).read())
```

North is up. To get from a position in the game back to coordinates, reverse the projection of the city: `lon = lon0 + x / metres_per_lon`, `lat = lat0 − z / metres_per_lat`.

## Regions

Please add your region here once you have worked with its data.

### Germany: North Rhine-Westphalia

Used for the four loops in and around Düsseldorf and for [Haxterberg und Almetal in Paderborn](../src/paderborn-course/README.md). The latter combines the Detmold map extract with DGM1, DOM1, LoD2 and aerial images. The checksums of the [course](../tools/paderborn-course/sources.sha256) and the [buildings](../tools/paderborn-city/sources.sha256) pin the inputs. The [Grafenberg example](../tools/grafenberg/README.md) combines elevation grids, aerial imagery and the textured city model. The [Paderborner Seentour](../src/paderborn-course/Seentour.md) uses the same map extract with a separate set of terrain, surface and aerial tiles for the northern lakes. Everything below is from Geobasis NRW under [DL-DE Zero 2.0](https://www.govdata.de/dl-de/zero-2-0), without registration.

| Product              | Folder on `https://www.opengeodata.nrw.de/produkte/geobasis/`                                                      | File name                              |
| -------------------- | ------------------------------------------------------------------------------------------------------------------ | -------------------------------------- |
| Terrain, 1 m         | [`hm/dgm1_tiff/dgm1_tiff/`](https://www.opengeodata.nrw.de/produkte/geobasis/hm/dgm1_tiff/dgm1_tiff/)              | `dgm1_32_<E>_<N>_1_nw_<year>.tif`      |
| Surface, 1 m         | [`hm/dom1_tiff/dom1_tiff/`](https://www.opengeodata.nrw.de/produkte/geobasis/hm/dom1_tiff/dom1_tiff/)              | `dom1_32_<E>_<N>_1_nw_<year>.tif`      |
| Buildings, LoD2      | [`3dg/lod2_gml/lod2_gml/`](https://www.opengeodata.nrw.de/produkte/geobasis/3dg/lod2_gml/lod2_gml/)                | `LoD2_32_<E>_<N>_1_NW.gml`             |
| Aerial images, 10 cm | [`lusat/akt/dop/dop_jp2_f10/`](https://www.opengeodata.nrw.de/produkte/geobasis/lusat/akt/dop/dop_jp2_f10/)        | `dop10rgbi_32_<E>_<N>_1_nw_<year>.jp2` |
| Aerial images as WMS | [`wms_nw_dop`](https://www.wms.nrw.de/geobasis/wms_nw_dop?SERVICE=WMS&REQUEST=GetCapabilities), layer `nw_dop_rgb` |                                        |

- **Tiles** are 1 × 1 km in ETRS89 / UTM 32N, [EPSG:25832](https://epsg.io/25832). `<E>` and `<N>` are the coordinates of the south-west corner in kilometres. The centre of Paderborn, for example, is in and around tile `483_5729`.
- **File lists:** each folder has an `index.json` with every file. The survey year differs between areas, so read the name from there instead of guessing it.
- **Map data:** Geofabrik splits the state into [five districts](https://download.geofabrik.de/europe/germany/nordrhein-westfalen.html). Paderborn is in `detmold-regbez`, Düsseldorf in `duesseldorf-regbez`.
- **Tools to start from:** [`tools/terrain`](../tools/terrain/README.md) for DGM1, [`tools/city`](../tools/city/README.md) and [`tools/nordstadt`](../tools/nordstadt/README.md) for LoD2, [`tools/fernrelief`](../tools/fernrelief/README.md) for aerial images. The tile ranges, the projection and the selected streets are fixed for Düsseldorf and have to be changed.
- **Watch out:** the building models contain no facades. Low water, high water and leaves differ between the flights for DGM1, DOM1 and the aerial images. A few garages have wrong heights.
- **Cities add their own data.** Düsseldorf publishes a textured city model under DL-DE Zero 2.0, see [`tools/twin`](../tools/twin/README.md). Other cities have different terms, so check them.

### Germany: Berlin

Used for the Havelrunde. From Geoportal Berlin under [DL-DE Zero 2.0](https://www.govdata.de/dl-de/zero-2-0).

- Terrain (DGM1), buildings (LoD2), summer and spring aerial images, vegetation heights, the tree register and street lamps. Links are in [`tools/berlin`](../tools/berlin/README.md), [`tools/havel-terrain`](../tools/havel-terrain/README.md) and [`tools/grunewald`](../tools/grunewald/README.md).
- The coordinate system is ETRS89 / UTM 33N, [EPSG:25833](https://epsg.io/25833), one zone further east than NRW.
- The terrain comes as XYZ text in ZIP files. Rows run from south to north.
- The photo-textured mesh model has separate terms, so we did not use it.
