# Preparing a Strom pre-release

[0.1.4 · Two new routes and workout planning](0.1.4.md) is the rider-facing text for GitHub Releases. Keep it useful on GitHub and in a source checkout. Link to the exact installer, checksum and source data. Give credit for contributed routes and flag unverified hardware behaviour.

## Identify what is shipping

- Start from the public `main` branch. Record the source commit, the installer build number, the data manifest and the current `gh-pages` commit. Keep the candidate in a separate worktree.
- Check `package.json`, the lockfile and both native property lists. Increment the bundle build number for a new build, even if the public version stays the same.
- [The installer version](../../produkt/download.json) and [the data version](../../scripts/assets.json) can advance independently. The README and website must point at the same installer. Link directly to the chosen pre-release.
- Keep generated files, raw data, recordings, profiles and signing material out of the source branch.

## Build the data archive

When publishing the complete development pack, review [the manifest](../../scripts/assets.sha256) and use that exact list for [the release](../../scripts/assets-release.sha256). Check the sources and licences of new files. Only named files from `public/` belong in the archive.

For 0.1.4 the following commands reproduce the archive on Linux with GNU tar and gzip. Start in the repository root with the verified development files in place. The archive contains paths relative to `public/`.

```bash
set -euo pipefail
export LC_ALL=C
mkdir -p .cache
run=$(mktemp -d "$PWD/.cache/release.XXXXXXXX")
npm run assets:check -- --current
cmp scripts/assets.sha256 scripts/assets-release.sha256
node --input-type=module > "$run/files" <<'JS'
import { readFileSync } from 'node:fs'
import { parseIndex } from './scripts/asset-id.mjs'
const files = parseIndex(readFileSync('scripts/assets-release.sha256', 'utf8'))
for (const name of files.map(file => file.name).sort()) console.log(name)
JS
pack=Strom-assets-0.1.4.tar.gz
tar --format=ustar --mtime=@0 --owner=0 --group=0 --numeric-owner --mode=0644 \
  --no-recursion -C public --verbatim-files-from --files-from="$run/files" -cf - \
  | gzip -n -9 > "$run/$pack"
(cd "$run" && sha256sum "$pack" > "$pack.sha256")
tar -tzf "$run/$pack" | diff -u "$run/files" -
mkdir "$run/unpacked"
tar -xzf "$run/$pack" -C "$run/unpacked"
manifest="$PWD/scripts/assets-release.sha256"
(cd "$run/unpacked" && sha256sum --quiet -c "$manifest")
```

Check the archive digest, URL and size against `scripts/assets.json`. In separate test checkouts, verify a clean import, an upgrade from the previous pack and a repeat sync that replaces zero files. Use the actual archive as the download response until the release is public. Recheck the real download afterwards.

## Verify the app

1. Run `npm ci`, `npm run build` and `npm test` in a fresh checkout without optional files. Open all seven routes in the test app. Repeat with the verified pack and `npm run test:full`.
2. Run `npm run test:e2e` with Chrome on the isolated port 5189. For route changes include [clearance and finish placement](../../tools/clearance/README.md) with the detailed and simplified scenery. Keep screenshots and reports in a new private output directory.
3. Build the production web files once. Verify their hashes on the packaging Mac. Run `native/mac-ble/test.sh` and `native/mac-app/test.sh`, then follow [Mac packaging](../../native/mac-app/README.md). Check the ad hoc signature and the map-data archive in the mounted image. Copy the app to a fresh folder and verify that the packaged runtime works independently of the checkout.
4. Record the results of a first install, a ride on the target Mac, Bluetooth signal checks and resistance release on a physical trainer separately. Describe outstanding checks in the review. An automated acknowledgement cannot prove physical release.

## Publish after review

Prepare a draft marked **pre-release** with the DMG, its checksum, and, for a new data pack, the archive and its checksum. Compare the uploaded bytes or server digests with the local files. Review the [staged website](../../produkt/README.md) and release text alongside the source.

After approval, verify that the merged tree matches the tested one. Point the tag at the merged commit and publish the pre-release. Verify the public downloads and hashes before deploying the staged website. Check the live English and German links, posters, mobile and desktop films, and the download version. Keep the previous release available.
