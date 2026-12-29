# Strom

Strom is an urban cycling app for indoor trainers. You ride through real cities in 3D, in Chrome on a Mac. The app reads power, cadence and heart rate over Bluetooth. Everything runs locally, without an account.

**Goal:** a ride so close to the real place that locals recognise it, and so smooth that you forget the browser. New cities are welcome. Follow [docs/Adding-a-city.md](docs/Adding-a-city.md) and [docs/Data-sources.md](docs/Data-sources.md).

## Find your way

| Folder                                              | What is inside                                                                       |
| --------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `src/world`                                         | Renderer, cameras, light, courses. `course.ts` lists all loops                       |
| `src/*-course`, `src/course`                        | Riding line and heights of each city                                                 |
| Other folders in `src`                              | Mostly one place or topic each, with its own README                                  |
| `src/ui`, `src/training`, `src/ride`, `src/sensors` | Interface, goals, riding physics, Bluetooth                                          |
| `tools`                                             | Scripts that turn open data into the world, plus tests and renders                   |
| `native`                                            | Mac app and Bluetooth helper                                                         |
| `docs`                                              | Developer notes. [Architektur.md](docs/Architektur.md) explains how it fits together |

Most READMEs and notes are in German. New ones may be in English. Read the README of a module before you change it.

## Commands

```sh
npm ci
npm run assets:sync   # optional published pack, about 393 MB
npm run assets:check  # add -- --current to require the full development pack
npm run dev           # development server on port 5187
npm run build         # type check and production build
npm test              # unit tests
npm run test:e2e      # interface in Chrome, port 5189
npm run test:rides    # rides through the real scenes
```

Port 5190 is the app people ride with. Never stop it, restart it or test against it, somebody may be on the bike. A test drive and a real ride also share one graphics chip.

## Working rules

- Use a branch and a worktree per task, starting from the public main branch. Follow [Contributing](CONTRIBUTING.md). Keep changes small.
- Format with Prettier. Reuse what is there before you add something, and avoid new dependencies.
- Every text in the interface exists in German and English: `t('Deutsch', 'English')`.
- Route IDs such as `city` or `havel` are stored in saved rides. Never rename them.
- Test what you change and report the result as it is. Say what you did not test. A simulated trainer proves nothing about a real one.
- Resistance control moves real hardware. It only starts after the rider confirms it, and it stops at once when asked.

## Quality of the world

- Take position, height and shape from survey data. Keep measured and estimated values apart in the README, with sources and dates.
- Leave out what no source shows. Do not invent facts.
- Compare every place with an official aerial image and with photos, then render the same view before and after a change.
- Judge scenes from the ride cameras, in motion, by day, in evening light and at dusk.
- Nothing may reach into the riding corridor. `tools/clearance` and `tools/encounters` check this.
- The scene also has to work without the data package.

## Graphics budget

The target is an Apple M1 with 8 GB of memory: 60 frames per second in the picture quality "Automatic".

- Do not delete fine detail that is too expensive. Keep it as a near level and show it only from close up.
- Put visibility ranges and densities into named constants in the module, so that a later level "Ultra" for stronger machines can raise them.
- "Ultra" is planned but not built. Do not add it as part of another task.
- Measure the frame rate on real hardware, with no second 3D scene open.

## Data and privacy

- Use open data only. No tracing from Google Maps, Street View or other closed services.
- Never commit credentials, GPS tracks, training files, Bluetooth IDs, private addresses or local paths.
- Keep hostnames, hardware inventories, per-machine logs and personal ride measurements out of public commits, release downloads and site files. Check embedded metadata too. Document the test method and the relevant results.
- Rendered pictures, films and large binaries stay out of Git.
- The app sends nothing to map servers while riding. Keep it that way.
- Treat downloaded survey data as read-only. Write results into your own new folder in `.cache/`, and delete only what you created yourself.

## Licences

The code is under the AGPL 3.0 or later. Data derived from OpenStreetMap is under the ODbL. Name every new source in the module README and in the app. The name Strom and its logo are not covered.
