# Strom website

[The public site](https://jwckr.github.io/strom/) lives on the `gh-pages` branch. Its source is here. The app’s [local tour](../tools/entdecken/README.md) runs offline and uses a separate set of previews.

The template pairs English and German copy as `[[English||Deutsch]]`. [The builder](bauen.mjs) takes the route shapes, distances and climbing from the same circuits as the app. It uses [download.json](download.json) for the Mac release, including the checksum link. GitHub’s latest-release URL skips pre-releases.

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

## Record the Paderborn ride

Use the full data pack and Chrome with hardware acceleration. The commands below use the [shared Linux GPU lock](../tools/rides/README.md) and an NVIDIA GPU. Use a fresh output directory for every take. Node 22.12 needs `--experimental-strip-types` for direct TypeScript imports. Use FFmpeg with libx264, libx265 and WebP support on Linux. On Apple silicon the HEVC encoder uses VideoToolbox.

```sh
npm run assets:check -- --current
export STROM_ASSETS="$PWD/public" STROM_VULKAN=1 CHROME=chrome
python3 tools/rides/gpu_job.py --wait 5400 --seconds 1800 "$run/films.jsonl" \
  node --experimental-strip-types produkt/aufnahmen.mjs "$run/input/filme" haxterberg fahrt-paderborn
node produkt/bauen.mjs "$run/input" "$run/site" --nur-filme haxterberg fahrt-paderborn
```

The route card comes from the market square in daylight. The scrolling sequence passes Schloß Hamborn in the evening. Both use the same rider, camera and framing as the other rides. [The recorder](aufnahmen.mjs) blends 24 frames to make each silent 24-second loop. The builder produces a poster from the first frame and three streams for each scene. H.264 covers phones at 720p and desktop browsers at 1080p. HEVC goes up to 1440p in the scrolling sequence. The two older films `rheinrunde` and `sonne` use the [shared recordings](../tools/stammfilm/README.md).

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

[The browser check](pruefen.mjs) serves only the staged files inside Playwright. It checks both languages, narrow screens, reduced motion, route links and playback. Inspect the screenshots and the loop transition. Check the actual release files separately before deploying. Only `.nojekyll`, `index.html` and the referenced files under `medien/` belong in the site output. The copied README is for comparison. See the [release checklist](../docs/releases/README.md).
