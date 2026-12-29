# Adding a city

This guide shows how the loops in Düsseldorf and Berlin were made, so that you can build one for your own city to the same standard. It works for any place with open map and elevation data. Where to find that data, with notes for single regions, is in [Data sources](Data-sources.md).

The best example to copy is Berlin. It was the second city, so its history shows every step of adding one. Look at [`src/havel-course`](../src/havel-course/README.md), [`src/havel-terrain`](../src/havel-terrain/README.md), [`src/world/havel.ts`](../src/world/havel.ts) and the tools with matching names. Most module READMEs are in German.

## What we aim for

Someone who lives there should recognise the place without reading a sign.

- **Measure first.** Position, height, footprint and direction come from survey data. What nobody can measure is estimated from photos, and the README says so.
- **Be honest about gaps.** If sources contradict each other or show nothing, write that down. Leave the object out rather than invent a fact.
- **Judge it from the saddle.** What counts is the view of the ride cameras at riding speed, by day, in evening light and at dusk. A pretty model in isolation proves little.
- **Keep it smooth.** The target is an Apple M1 with 8 GB of memory at 60 frames per second in the picture quality "Automatic". Expensive detail stays, but only shows up close.
- **Always rideable.** The road has to be free of walls, branches and terrain. The loop also has to work when the large data files are missing.
- **Only open data.** Every source allows reuse in a free, public project, and is named.

## The steps

| Step                     | Result                                                 | Example                                                                                                  |
| ------------------------ | ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------- |
| 1. Research the loop     | A route worth riding, with 10 to 20 places to look at  | [`itinerary.py`](../tools/havel-course/itinerary.py)                                                     |
| 2. Pin the data          | A script that downloads fixed versions, with checksums | [`tools/berlin`](../tools/berlin/README.md)                                                              |
| 3. Build the course      | A closed, smooth line with heights                     | [`tools/havel-course`](../src/havel-course/README.md)                                                    |
| 4. Make it rideable      | The city in the menu, on simple ground                 | [`src/world/course.ts`](../src/world/course.ts)                                                          |
| 5. Terrain               | Real relief, water and ground colours                  | [`tools/havel-terrain`](../tools/havel-terrain/README.md)                                                |
| 6. Buildings             | The city along the road                                | [`tools/havelstadt`](../tools/havelstadt/README.md)                                                      |
| 7. Landmarks             | The places people know, one module each                | [`src/karlsberg`](../src/karlsberg/README.md), [`src/bilkerkran`](../src/bilkerkran/README.md)           |
| 8. Trees, light and life | Vegetation, lamps, people, traffic, sound              | [`tools/grunewald`](../tools/grunewald/README.md), [`src/havelmenschen`](../src/havelmenschen/README.md) |
| 9. Compare and correct   | Pictures next to aerial images and photos              | [Below](#9-compare-with-aerial-images-and-photos)                                                        |
| 10. Test and hand over   | Free road, steady frame rate, films, a pull request    | [Below](#10-test-and-hand-over)                                                                          |

Finish steps 1 to 4 before you start on scenery. A rideable line on plain ground quickly shows whether the loop is fun. Moving the course later means redoing everything that stands next to it.

## 1. Research the loop

- Aim for a closed loop of roughly 9 to 40 km. Look for variety: old town, water, a park, a climb, a wide view.
- Collect places from official tourism and heritage pages, local cycling sites and Wikimedia Commons. Note for each place what makes it recognisable, on which side of the road it stands and from how far you can see it.
- Follow real paths in OpenStreetMap. List the way IDs in riding order. The generator then checks road class, surface, access and one-way rules.
- Use other people's tours for ideas only. Never import a GPS track, neither theirs nor your own. Tracks reveal where people live.
- Check early whether open elevation data and building models exist for the whole loop. That decides how good the result can get.

## 2. Pin the data

- Write one script per city that downloads everything into a cache outside the repository, such as `~/.cache/strom-<city>/`. Running it again must only fetch what is missing.
- Store a SHA-256 list next to the script. Providers replace files without notice. Keep your own copy of the originals.
- Load gently: two downloads at a time, and no server requests from the app while riding.
- Note the provider, the exact product, its date, the licence and the link. For aerial images, the flight date matters. Trees, building sites and water levels change.

**Coordinates.** Each city has its own origin. One unit is one metre, x points east, z points **south**, y points up.

```text
x = (lon − lon0) × metres per degree of longitude
z = (lat0 − lat) × metres per degree of latitude
y = height above sea level − reference level
```

Pick `lon0` and `lat0` near the middle of the loop. This gives the two scale factors:

```python
from math import cos, radians
f = radians(lat0)
metres_per_lon = 111412.84 * cos(f) - 93.5 * cos(3 * f)
metres_per_lat = 111132.92 - 559.82 * cos(2 * f) + 1.175 * cos(4 * f)
```

Convert official grids with `pyproj` and `always_xy=True`. Swapped axes and a raster that runs from the wrong corner are the most common mistakes, so test a few known points. Raster values often sit in the middle of a cell, which shifts them by half a cell.

**Water.** The renderer always draws a water surface at y = 0. In Düsseldorf that is the Rhine, in Berlin the Havel. In a city without a large river, choose a reference level below the lowest visible ground, so that this surface stays hidden, and model ponds and streams at their own height. `geography` still expects two banks and `src/ambience/places.ts` reads them, so plan a small change there.

## 3. Build the course

- Join the ways at shared nodes and close the loop. Replace kerb-level zigzags with arcs. Our tightest curves have a radius of about 23 m.
- Smooth the line, shift it to the right-hand side and sample it every 3.6 to 4 m.
- Take heights from the terrain model. A terrain model shows the ground **below** bridges, so interpolate across decks. Also check underpasses and level crossings one by one.
- Smooth the height profile and look at the steepest edges. Our loops stay below about 7 %.
- **Check the seam.** Measure curve radius and heights again after the last smoothing, across the point where the lap ends and starts over. Do this for the shifted riding line and the camera as well, not only for the centre of the road. Then film a ride across metre zero. A kink there comes back every lap.
- Validate the result against the inputs: distance to the original paths, height differences, no self-crossing, distance to buildings. Put the numbers in the README. For Berlin, 95 % of all points are within 2.25 m of the mapped paths.
- Export `route`, `segments`, `landmarks`, `bridges`, `spans`, banks and basins like [`src/havel-course/index.ts`](../src/havel-course/index.ts), and add tests that need no raw data.

## 4. Make it rideable

Add the new ID to `RouteId` and the city to `regionTitles` in [`src/world/course.ts`](../src/world/course.ts), then run `npm run typecheck`. The ID ends up in saved rides, so never rename it later.

TypeScript reports the tables that need an entry:

- `circuits` in `src/world/course.ts`
- `src/world/climbs.ts`, `photoCamera.ts`, `partnerLane.ts`, `finishLine/mounts.ts` and `finishCrowd/zones.ts`
- `src/ui/curtain.ts`, `routeModel.ts`, `RoutePage.tsx`, `TrendView.tsx`, `WorkoutReport.tsx` and `RideReport.tsx`
- some tests

**It does not report the following places.** They check for one city and treat everything else as Düsseldorf, so a new city would silently get the wrong map, heights or scene:

| File                                                                                                                   | What to add                                                   |
| ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `src/world/course.ts`                                                                                                  | `region` and `geography` of the circuit                       |
| `src/world/renderer.ts`                                                                                                | Loading your scene module, river life only where it belongs   |
| `src/training/profile.ts`                                                                                              | The list of allowed routes, otherwise the choice is forgotten |
| `src/ui/curtain.ts`                                                                                                    | `routeOrder` for the menu                                     |
| `src/ui/mapData.ts`, `Map.tsx`, `ActivityMap.tsx`, `RoutePage.tsx`, `routeModel.ts`                                    | Base map, labels, river outline, reference level              |
| `src/world/stops.ts`, `rideCamera.ts`                                                                                  | Start points and camera glances at the sights                 |
| `src/world/finishLine/profile.ts`, `finishLine/terrain.fixture.ts`, `finishCrowd/openGround.fixture.ts`                | Road width and ground at the finish                           |
| `src/ambience/places.ts`, `src/cycling-life/traffic.ts`                                                                | Sound and oncoming cyclists                                   |
| `tools/welcome/routes.mjs`, `tools/welcome/shots.mjs`, `src/ui/welcomeFilm.ts`                                         | Menu films, and scenes, cities and times of the start film    |
| `src/main.tsx`, `tools/rides/run.mjs`, `tools/rides/app.mjs`, `tools/lampenfeld/load.ts`, `tools/encounters/ground.ts` | Test drives                                                   |
| `tools/cartography/generate.py`                                                                                        | Bounds and projection of the offline map                      |
| `src/ui/Settings.tsx`, `native/mac-app/licenses.mjs`                                                                   | Credits for your sources                                      |

To find all of them, search for `'havel'`, `'berlin'` and `'duesseldorf'`.

Then write a scene module like [`src/world/havel.ts`](../src/world/havel.ts). It returns a list of stages. Each stage has a `root` group, an `update` and a `dispose`, and stops loading when its `AbortSignal` fires. Start with ground and road only.

## 5. Terrain

- Use a terrain model with a 1 m grid if there is one. Near the road we draw 1 m cells, further out 2, 4 and 8 m.
- Fit the ground to the road, not the other way round. Lower it a little under the asphalt and blend the shoulders into the relief.
- Derive ground colours from open aerial images at low resolution, plus map data for forest, grass and built-up areas.
- Shorelines come from map data and the aerial image. Expect them to disagree with the terrain model, because the water level differed on each survey day.
- Provide a small fallback in the repository for people without the data package.

## 6. Buildings

- Official 3D models (LoD2) contain footprints and real roof shapes, but no windows. Without them, use OpenStreetMap footprints with heights and simple roofs.
- Keep complete buildings near the road and thin out with distance. Bake everything offline into one compact file.
- Take facades from open textured city models where the licence allows it. Otherwise vary plaster, brick, window rhythm and ground floor by district, based on photos.
- Remove the generic block wherever you model a landmark by hand.
- Check that no building part reaches into the riding corridor.

## 7. Landmarks

Give each place its own folder with a module, tests and a README. These sections have proven useful:

1. **Position** in metres along the ride and its offset from the riding line. If you have to move something so that the road stays free, say by how much.
2. **Measured and estimated**, as a table:

   | Measured                                                      | Estimated              |
   | ------------------------------------------------------------- | ---------------------- |
   | Footprint and direction from the aerial image of 7 April 2025 | Thickness of the beams |
   | Height from the surface model minus the terrain model         | Window sizes, wear     |

3. **Sources** with links, dates and licences.
4. **Cost**: triangles, draw calls, distances at which detail appears.
5. **Limits**: what is missing or simplified.

Heights are easy to measure: the surface model includes roofs and trees, the terrain model does not. The difference is the height of the object.

Spend your effort where the camera looks. Work out how close the road gets and how long an object stays in view before you model rivets.

## 8. Trees, light and life

- Place trees from the city's tree register, vegetation heights or the surface model. Get the species right along the avenues, people notice.
- Street lamps, benches, bus stops and signs from open registers and map data make a street believable.
- People, traffic, trams and boats follow paths that never touch the riding corridor. Think of what is typical here: a market, rowers, a historic bus.
- Use sound sparingly. Record it yourself, synthesise it or use CC0 files. Note the origin.
- Put visibility ranges and densities into named constants at the top of the module.

## 9. Compare with aerial images and photos

This step makes the difference. Repeat it for every section of the loop.

1. **Render fixed views.** The same metre, camera, light and time every time:

   ```sh
   COURSES=city STATIONS='1186 1850 2535' CAMERA=chase LIGHT=day \
     STROM_REPORT="$PWD/.cache/compare" npm run test:rides
   ```

2. **Get the aerial image of the same spot** from an open official service. [Data sources](Data-sources.md#aerial-image-of-one-spot) has a script for that.
3. **Compare from above.** Do kerbs, paths, tree rows, building edges and shorelines match? Measure the offset in metres.
4. **Compare at eye level** with freely accessible photos from a similar position. Check the silhouette, proportions, colours and what stands in front.
5. **Write down each deviation** with its metre, cause and decision: fix it, accept it or leave it open.
6. **Fix it and render the same view again.** Put before and after side by side. Two pictures with different cameras or light prove nothing.
7. **Ride past it.** Flicker, popping and floating objects only show in motion. Look at a film of the section, in all three kinds of light.

Look at copyrighted photos and commercial satellite maps for orientation at most. Never trace from them, measure in them or copy them into the project. Street-level photos also need a licence before they go anywhere near the repository.

Let somebody else review the result, ideally someone who knows the city. Give them the pictures and the metres, not your own verdict.

## 10. Test and hand over

```sh
npm run build
npm test
STROM_ASSETS="$PWD/public" STROM_FALLBACK=1 \
  npx vitest run tools/clearance tools/encounters --maxWorkers=1 --reporter=verbose
COURSES=yourcity npm run test:rides
```

- [`tools/clearance`](../tools/clearance/README.md) checks every triangle against the riding corridor and the cameras. [`tools/encounters`](../tools/encounters/README.md) does the same for everything that moves. Add your city to both. Without the two variables, the tests skip loops with missing data files and the simple world without the data package. Check in the output that your loop really ran in both versions.
- Measure the frame rate on a Mac while no other 3D scene is open. Test an entire lap, also at dusk with all lamps lit.
- The finish line, the spectators and the free camera use generated tables. Their tests can write them, see [`src/world/finishLine`](../src/world/finishLine/README.md) and [`src/world/finishCrowd`](../src/world/finishCrowd/README.md).
- The menu needs one short film and one still per kind of light. List them in [`tools/welcome/routes.mjs`](../tools/welcome/routes.mjs), then render them with [`tools/welcome`](../tools/welcome/README.md). Its option `--all` only knows the films in that list.
- The film on the start page shows a map with the name of each place. If you add scenes from your city, update the film, [`tools/welcome/shots.mjs`](../tools/welcome/shots.mjs) and [`src/ui/welcomeFilm.ts`](../src/ui/welcomeFilm.ts) together. Otherwise the map names the wrong place. The renderer of that film is not in the repository, so tell us which scenes you would like and we will render them.
- [`tools/rides/gpu_job.py`](../tools/rides/gpu_job.py) is for a Linux machine with an NVIDIA card. On a Mac, call the render tools directly.

**Large files stay out of Git.** Bake them into `public/<city>/`, add that folder to `.gitignore` and note the size and SHA-256 in your README. Link the files and their checksums in your pull request. Maintainers update the development index after testing. The [published index](../scripts/assets-release.sha256) must always match the archive in [assets.json](../scripts/assets.json).

**Pull request.** Send one step at a time, starting with the course. Each release replaces the contents of the public repository with a snapshot from our working copy, so accepted changes are carried over there by hand.

A step is done when:

- [ ] sources, dates and licences are in the README, and nothing private is in the files
- [ ] measured and estimated values are kept apart
- [ ] the same views were compared before and after, by day, in evening light and at dusk
- [ ] road and cameras are clear, with and without the large data files
- [ ] the frame rate was measured, or the README says that it was not
- [ ] somebody else has looked at it

## Working with coding agents

Much of Strom was built with coding agents. What helped:

- **One agent, one place.** Give each its own branch and worktree, and a clear stretch such as "metres 1,060 to 1,630, the crane on the right". One person or agent puts the parts together.
- **Ask for evidence.** Demand numbers, sources and pictures. "Looks good" is not a result.
- **Separate building and reviewing.** A fresh agent gets the code, the data and the pictures, but not the author's opinion.
- **Protect the originals.** Survey data is read-only for everyone. Each run writes into its own new folder. A review once deleted a shared cache here, and only the second copy saved it.
- **One graphics job at a time.** Two scenes on one chip ruin both measurements.

A brief can look like this:

```text
Build the market square on the <city> loop, metres 2,300 to 2,650.
Read AGENTS.md, docs/Adding-a-city.md and src/bilkerkran/README.md as an example.
Research the square first: official pages, open data, map data, free photos.
Take positions and heights from the pinned survey data in <cache>, read-only.
Write a table of what is measured and what is estimated, with sources.
Keep the riding corridor and the camera free. Add tests.
Render metres 2,320, 2,450 and 2,600 by day and at dusk, before and after.
Compare them with the aerial image. List every deviation you leave.
```
