# Strom website

[The public site](https://jwckr.github.io/strom/) lives on the `gh-pages` branch. Its source is here. The app’s [local tour](../tools/entdecken/README.md) runs offline and uses a separate set of previews.

The template pairs English and German copy as `[[English||Deutsch]]`. [The builder](bauen.mjs) takes the route names, shapes, distances and climbing from the same circuits as the app. It uses [download.json](download.json) for the Mac release, including the checksum link. GitHub’s latest-release URL skips pre-releases.

## Stage a page

From the repository root, run `npm ci`. Start with a copy of the last published media in a fresh directory. This leaves the live site alone.

```sh
set -eu
mkdir -p .cache
run=$(mktemp -d "$PWD/.cache/website.XXXXXXXX")
mkdir "$run/site" "$run/input"
git fetch origin gh-pages
git archive origin/gh-pages | tar -xf - -C "$run/site"
node produkt/bauen.mjs "$run/input" "$run/site" --nur-text
```

Text changes reuse the existing media. When adding a ride, generate its missing films before checking the page. A full rebuild expects `filme/*.mp4` plus `en/` and `de/` containing `cockpit.png`, `live.png` and `umkleide.png`. Keep source recordings, test pictures and reports outside the source tree.

## Record the rides

Use the full data pack and Chrome with hardware acceleration. The commands below use the [shared Linux GPU lock](../tools/rides/README.md) and an NVIDIA GPU. Use a fresh output directory for every take. Node 22.12 needs `--experimental-strip-types` for direct TypeScript imports. Use FFmpeg with libx264, libx265 and WebP support on Linux. On Apple silicon the HEVC encoder uses VideoToolbox.

```sh
npm run assets:check -- --current
export STROM_ASSETS="$PWD/public" STROM_VULKAN=1 CHROME=chrome
python3 tools/rides/gpu_job.py --wait 5400 --seconds 1800 "$run/films.jsonl" \
  node --experimental-strip-types produkt/aufnahmen.mjs "$run/input/filme" grafenberg seentour
node produkt/bauen.mjs "$run/input" "$run/site" --nur-filme grafenberg seentour
```

The example records the two new route cards for 0.1.4. The shots follow the [daytime previews](../tools/welcome/routes.mjs). The Grafenberg take starts 10 m farther along Rennbahnstraße, at 6,456 m. This keeps the camera warm-up clear of the [oncoming cyclist](../src/cycling-life/traffic.ts). The Seentour starts at 23,675 m. Both use the full website camera, club kit and recording resolution. Grafenberg requires `grafenberg/ufer.bin` and the Seentour requires `paderborn/seentour.bin`. To record a different scene, use its name from the table in both commands. Give each recording its own log and a fresh output directory.

| Location on the page | Film                          | View                                                                    |
| -------------------- | ----------------------------- | ----------------------------------------------------------------------- |
| Title                | `rheinufer`                   | Düsseldorf’s harbour crane in the evening sun                           |
| First transition     | `fahrt-havel`                 | Berlin, through Grunewald forest                                        |
| Second transition    | `fahrt-abend`                 | Düsseldorf, towards the Oberkassel Bridge at dusk                       |
| Third transition     | `fahrt-paderborn`             | Paderborn, past Schloß Hamborn in the evening                           |
| First pair           | `grafenberg`, `seentour`      | Rennbahnstraße in Düsseldorf and the shore of the Padersee in Paderborn |
| Second pair          | `rheinrunde`, `rheinschleife` | Medienhafen and the castle ruins                                        |
| Third pair           | `loericker`, `havelrunde`     | A Rhine bridge and Havelchaussee                                        |
| Full-width card      | `haxterberg`                  | Paderborn’s market square                                               |
| Before the download  | `sonne`                       | A wider view of the Rhine promenade and Rheinturm                       |

[The recorder](aufnahmen.mjs) checks the files used for each scene against the data manifest. It saves the camera settings, timing and file hashes beside the recording. Keep that JSON with the original film, outside the published site. [The camera](fahrt.mjs) keeps the rider on the right of the frame throughout the diagonal transitions. It covers about 197 m in 24 seconds at 85 rpm. The wheels and cranks complete whole turns during the loop. Each frame combines four samples at slightly different positions and times. The last 24 frames blend into the start.

For `sonne` use the separate [wide shot](../tools/stammfilm/README.md). Its 360 frames still need the blend. The builder expects 720 frames for all other recordings. All inputs are silent, at 2560 × 1440 and 30 frames per second.

The builder produces a poster from the first frame and three silent streams per scene. The [player](filme.js) uses 720p H.264 for narrow cards and small touch screens, and 1080p H.264 for larger views. Above 1920 CSS pixels it can select HEVC at up to 1440p. Foliage, water and road surfaces need more bandwidth in both Havel films, the Große Rheinschleife, Grafenberg and the Seentour.

The opening section plays the visible scene or two scenes during a wipe. Farther down the page, only the row closest to the centre plays. Leaving a scene releases its video source. The player tries the smaller stream once on a load error or after seven seconds without playback progress. The small stream keeps buffering even on slower connections. If playback is blocked, the small stream fails or the visitor prefers reduced motion, a button starts the video on demand.

## Capture the interface

Build the app with `npm run build`. Start `node scripts/start.mjs --test-app` in a separate terminal, from the same checkout. Keep the port free of other tests. [The screenshot script](bilder.mjs) reads only the test app at `localhost:5189`, opens a fresh browser profile for each language and uses simulated power. Stop the test server you started after the capture.

```sh
python3 tools/rides/gpu_job.py --wait 5400 --seconds 600 "$run/screens.jsonl" \
  node --experimental-strip-types produkt/bilder.mjs "$run/screens"
node produkt/bauen.mjs "$run/screens" "$run/site" --nur-bilder
```

Review all six images for complete text, a fully loaded rider and a visible chart. The timing of the demo depends on the machine.

## Check the result

```sh
python3 tools/rides/gpu_job.py --wait 5400 --seconds 600 "$run/page.jsonl" \
  node produkt/pruefen.mjs "$run/site" "$run/report"
```

[The browser check](pruefen.mjs) serves only the staged files inside Playwright. It checks both languages, six viewport sizes, reduced motion, all seven route outlines, credits and playback. Compare the first two cards with the [Grafenberger Bergrunde](../src/grafenberg-course/README.md) (22.0 km, 165 m) and the [Paderborner Seentour](../src/paderborn-course/Seentour.md) (25.9 km, 66 m). Only these two cards carry the 0.1.4 label. Check the rider’s position at each diagonal transition in the screenshots. Watch the loop boundaries in each film. Check the actual release files separately before deploying. Only `.nojekyll`, `index.html` and the referenced files under `medien/` belong in the site output. The copied README is for comparison. See the [release checklist](../docs/releases/README.md).

Run the [video regression check](video-test.mjs) against the staged files in Chrome and Playwright WebKit. It simulates a blocked automatic start and a page returning from the back-forward cache, taps the play button, checks offscreen unloading and tests a missing desktop stream with real local video files. At 1680 pixels wide it checks that both new rides play together at 1080p. It also simulates a premature playback event followed by a stalled stream.

```sh
node produkt/video-test.mjs "$run/site"
npx playwright install webkit
WEBKIT=1 node produkt/video-test.mjs "$run/site"
```

On an iPhone and in Safari on a Mac, also try a fresh visit, scrolling back through the scenes and returning from another tab. With autoplay disabled, check that the button stays tappable during the wipe.
