# Contributing to Strom

Development happens on [`main`](https://github.com/jwckr/strom). Base each change on the latest public commit. Use one branch and worktree per task. If you work from a fork, fetch the upstream branch before you start. Keep unrelated experiments separate so a pull request can be reviewed and merged on its own.

## Local checks

Use Node.js 22.12 or later. These steps work on macOS and Linux without a trainer, an account or a data download.

```sh
npm ci
npm run build
npm test
```

For development, use `npm run dev` on port 5187. Playwright uses a separate test server on 5189. Port 5190 belongs to the rider. Leave a running ride and its browser profile alone. Keep test output in a fresh directory under `.cache/` and treat shared inputs as read-only.

## Check the world with data

```sh
npm run assets:sync
npm run assets:check
npm run build
npm run test:full
```

The [download](scripts/assets.json) and [released file list](scripts/assets-release.sha256) go together. Version 0.1.2 includes the Paderborn city model and all five preview sets. After updating from 0.1.1, repeat the sync to bring an older pack up to date. Development can add new assets before the next release. When the complete [development set](scripts/assets.sha256) is available locally, use it explicitly.

```sh
STROM_ASSETS=/path/to/unpacked/files npm run assets:sync
npm run assets:check -- --current
```

The ordinary check identifies the installed set. The strict check requires the development set. You can build and ride every loop without the additional data. Both Paderborn loops and Grafenberg use simpler buildings without their city models. Missing previews fall back to illustrations of each route.

## Send a pull request

Describe the change, how to try it, which checks ran and what remains untested. Distinguish a simulated trainer from a real one, and software rendering from a frame-rate measurement on the target Mac. For a route change, follow [Adding a city](docs/Adding-a-city.md) and document the [data sources](docs/Data-sources.md). Save the existing route IDs so earlier rides remain readable.

Review the staged diff, including new files. Leave recordings, personal rides, device IDs, credentials, local paths and generated media out of Git. Use a public commit email you are comfortable sharing. Treat a dependent contribution as a separate review after its base has landed.

## Release checks

The source version, the Mac installer and the data archive can advance independently.

- Keep the Mac download in [the README](README.md) and [the product page](produkt/download.json) on an available installer. Change both together after verifying the file and its checksum.
- Publish data separately. Verify a clean import and the per-file checksums before updating the archive URL, digest, size and released file list together. Keep the development list current for local packaging.
- Before shipping an app, run the strict data check, rebuild from a clean checkout and test the signed Mac bundle. Check resistance release on real hardware and frame pacing on the target Mac separately.

See [preparing a pre-release](docs/releases/README.md) for the data, installer and website checks. The [developer guide](docs/Entwicklung.md) and [Mac packaging notes](native/mac-app/README.md) describe the local workflow.
