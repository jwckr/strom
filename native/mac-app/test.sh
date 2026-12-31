#!/bin/bash
set -euo pipefail

cd "$(dirname "$0")/../.."
[[ ! -L .cache ]] || { echo ".cache darf kein Link sein." >&2; exit 1; }
mkdir -p .cache
tmp="$(mktemp -d "$PWD/.cache/mac-app-test.XXXXXX")"
trap 'rm -rf "$tmp"' EXIT

# This is the only server script executed in these tests. No network, UI or Bluetooth.
fake="$tmp/Fake Resources"
mkdir -p "$fake"/{dist,scripts,.cache}
echo index > "$fake/dist/index.html"
mkdir "$fake/dist/entdecken"
echo panorama > "$fake/dist/entdecken/index.html"
echo bridge > "$fake/scripts/ble-bridge.mjs"
printf '\x00\x03\x05\xff' > "$fake/.cache/strom-ble"
printf '#!/bin/sh\necho v22.11.0\n' > "$fake/old-node"
chmod +x "$fake/old-node"
cat > "$fake/scripts/start.mjs" <<'JS'
import assert from 'node:assert/strict'
import { appendFileSync } from 'node:fs'
assert.deepEqual(process.argv.slice(2), ['--no-build', '--no-open'])
assert.equal(process.env.NODE_OPTIONS, undefined)
setTimeout(() => process.exit(1), 10000)
process.on('SIGTERM', () => {
  appendFileSync('started', ',stopped')
  process.exit(0)
})
appendFileSync('started', 'started')
JS
xcrun --sdk macosx swiftc -swift-version 5 -warnings-as-errors -j 1 -parse-as-library \
  native/mac-app/Server.swift native/mac-app/tests/ServerTests.swift -o "$tmp/tests"
# tests/launcher.test.mjs checks the same definition against the real start.mjs.
# The bundled runtime comes first. An unusable one falls back to an installed Node.
mkdir "$fake/node"
printf '#!/bin/sh\necho v22.11.0\n' > "$fake/node/node"
chmod +x "$fake/node/node"
version="$(cat "$fake"/scripts/{start,ble-bridge}.mjs "$fake/dist/index.html" "$fake/dist/entdecken/index.html" "$fake/.cache/strom-ble" | shasum -a 256 | cut -d " " -f 1)"
NODE_OPTIONS=--not-a-node-flag "$tmp/tests" "$fake" "$(command -v node)" "$version"

# Exercise the real packaging script in a separate, disposable producer.
producer="$tmp/Test Producer"
web="$tmp/Abnahme 1"
mkdir -p "$producer"/{native,scripts,public} "$web"/{assets,atmo,havelstadt}
cp LICENSE "$producer/"
cp -R native/mac-app native/mac-ble "$producer/native/"
cp scripts/{start,ble-bridge,asset-id}.mjs scripts/assets.sha256 "$producer/scripts/"
cp public/strom.svg public/strom-klein.svg "$producer/public/"
mkdir -p "$producer/node_modules" "$producer/src/ort"
cp -cR node_modules/{three,react,react-dom,scheduler,idb,@phosphor-icons,@fontsource,@fontsource-variable} "$producer/node_modules/"
mkdir -p "$producer/src/grafenberg" "$producer/src/paderborn"
cp src/grafenberg/duesselBridges.ts "$producer/src/grafenberg/"
cp src/paderborn/lakeField.ts "$producer/src/paderborn/"
echo 'export const points = [[1,2]]' > "$producer/src/ort/survey.ts"
echo '[[1,2]]' > "$producer/src/ort/wege.json"
echo 'export const secret = 1' > "$producer/src/ort/engine.ts"
cp public/strom.svg public/strom-klein.svg "$web/"
echo '<title>Strom</title><script type="module" src="/assets/test.js"></script>' > "$web/index.html"
echo 'export {}' > "$web/assets/test.js"
echo 'audio' > "$web/atmo/riverside.mp3"
echo 'geometry' > "$web/havelstadt/lake.bin"
node --input-type=module - "$producer" "$web" <<'JS'
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {installedAssets,webManifest} from './scripts/asset-id.mjs'
const [project, dist] = process.argv.slice(2)
const {id}=await installedAssets(project,dist)
const html=readFileSync(dist+'/index.html','utf8')+'<meta name="strom-assets" content="'+id+'">'
mkdirSync(dist+'/entdecken')
writeFileSync(dist+'/index.html',html)
writeFileSync(dist+'/entdecken/index.html',html)
writeFileSync(dist+'/strom-web.json',webManifest({
  'index.html':html, 'entdecken/index.html':html, 'assets/test.js':readFileSync(dist+'/assets/test.js')
}))
JS
build="$producer/native/mac-app/build.mjs"
reject() {
  if node "$build" "$@" > "$tmp/unexpected" 2>&1; then
    echo "Fehlerhafter Build akzeptiert: $*" >&2
    exit 1
  fi
}
reject "$web" # missing local cache
bash "$producer/native/mac-ble/build.sh"
mv "$producer/.cache/strom-ble" "$tmp/expected-helper"
printf 'stale' > "$producer/.cache/strom-ble"
chmod +x "$producer/.cache/strom-ble"
reject "$web" # missing runtime
runtime="$(node native/mac-app/runtime.mjs)"
mkdir "$producer/.cache/runtime"
cp -cR "$runtime" "$producer/.cache/runtime/"
echo changed >> "$producer/.cache/runtime/${runtime##*/}/node"
reject "$web" # modified runtime
cp "$runtime/node" "$producer/.cache/runtime/${runtime##*/}/node"
reject "$producer" # source checkout
reject "$web" "$tmp" # no custom output path
for file in Fahrt.gpx .env credentials.json Strom-Probe-2026-12-27.csv; do
  touch "$web/$file"
  reject "$web"
  rm "$web/$file"
done
ln -s "$producer/scripts/start.mjs" "$web/leak.js"
reject "$web"
rm "$web/leak.js"
mv "$producer/.cache" "$producer/cache"
ln -s cache "$producer/.cache"
reject "$web"
rm "$producer/.cache"
mv "$producer/cache" "$producer/.cache"
echo 'changed' > "$web/atmo/riverside.mp3"
reject "$web"
grep -q 'Streckendaten' "$tmp/unexpected"
echo 'audio' > "$web/atmo/riverside.mp3"
echo 'export []' > "$web/assets/test.js"
reject "$web"
grep -q 'assets/test.js' "$tmp/unexpected"
echo 'export {}' > "$web/assets/test.js"
mkdir "$producer/.cache/Strom.app"
echo keep > "$producer/.cache/Strom.app/marker"
app="$(node "$build" "$web")"
[[ "$app" == "$producer/.cache/strom-app-"*"/Strom.app" ]]
[[ "$(cat "$producer/.cache/Strom.app/marker")" == keep ]]
mv "$app" "$tmp/Strom.app"
app="$tmp/Strom.app"
resources="$app/Contents/Resources"
diff -r "$web" "$resources/dist"
diff -r "$producer/scripts" "$resources/scripts"
[[ "$(cat "$producer/.cache/strom-ble")" == stale ]]
cmp "$tmp/expected-helper" "$resources/.cache/strom-ble"
[[ -x "$resources/.cache/strom-ble" && -s "$resources/Strom.icns" ]]
[[ -z "$(find "$app" -type l -print)" ]]
[[ -z "$(find "$app" -name node_modules)" ]]
[[ "$("$resources/node/node" --version)" == "${runtime##*/}" ]]
grep -q 'GNU AFFERO GENERAL PUBLIC LICENSE' "$resources/Lizenzen/Lizenzen.html"
grep -q 'Node.js v22' "$resources/Lizenzen/Lizenzen.html"
[[ "$(unzip -Z1 "$resources/Lizenzen/Strom-Kartendaten.zip" | grep -v '/$' | sort | xargs)" == \
  "Strom-Kartendaten/LIESMICH.txt Strom-Kartendaten/grafenberg/duesselBridges.ts Strom-Kartendaten/ort/survey.ts Strom-Kartendaten/ort/wege.json Strom-Kartendaten/paderborn/lakeField.ts" ]]
echo 'changed' > "$web/index.html"
rm -rf "$producer" "$web"
plutil -lint "$app/Contents/Info.plist"
plutil -lint "$resources"/{de,en}.lproj/InfoPlist.strings
lipo "$app/Contents/MacOS/Strom" -verify_arch arm64
codesign --verify --strict "$resources/.cache/strom-ble"
codesign --verify --strict "$resources/node/node"
codesign --verify --deep --strict "$app"
echo "OK – vollständige, verschiebbare und signierte lokale Kopie"
