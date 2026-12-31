import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { installedAssets, verifyWebAssets, webManifest } from './scripts/asset-id.mjs'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

// The Mac launcher and npm start both hash the HTML, even when only a film changed.
const project = fileURLToPath(new URL('.', import.meta.url))
let media: Awaited<ReturnType<typeof installedAssets>> | undefined
let verifyCopy = false

export default defineConfig({
  cacheDir: process.env.VITEST ? 'node_modules/.vite-vitest' : 'node_modules/.vite',
  plugins: [
    react(),
    {
      name: 'strom-assets',
      async config(config, { mode }) {
        // The film edition assembles its own panorama before the build. Its
        // posters differ from those in public, even on a complete installation.
        const staged = mode === 'film' && config.build?.copyPublicDir === false && config.build.outDir
        const directory = resolve(project, staged || 'public')
        if (!process.env.VITEST) media = await installedAssets(project, directory)
        return {
          define: {
            'import.meta.env.STROM_MISSING_SCENES': JSON.stringify(media?.missingScenes ?? []),
            'import.meta.env.STROM_GRAFENBERG_FRONTS': existsSync(
              resolve(directory, 'grafenberg/ufer.bin'),
            ),
            'import.meta.env.STROM_BASE_ONLY': media?.baseOnly ?? false,
            // A standalone panorama can be installed without the rest of the scenery.
            'import.meta.env.STROM_NO_PANORAMA':
              !existsSync(resolve(directory, 'panorama/rider.webp')) &&
              !existsSync(resolve(directory, 'panorama/lights.json')),
            // The survey and unit tests supply their own buildings through fetch.
            'import.meta.env.STROM_SIMPLE_SEENTOUR':
              !process.env.VITEST && !existsSync(resolve(directory, 'paderborn/seentour.bin')),
            'import.meta.env.STROM_SIMPLE_PADERBORN':
              !process.env.VITEST && !existsSync(resolve(directory, 'paderborn/stadt.bin')),
          },
        }
      },
      configResolved(config) {
        verifyCopy = config.mode === 'film' || Boolean(config.publicDir && config.build.copyPublicDir)
      },
      generateBundle: {
        order: 'post',
        handler(_, bundle) {
          if (!bundle['index.html']) return
          const files = Object.fromEntries(
            Object.values(bundle).map((output) => [
              output.fileName,
              output.type === 'chunk' ? output.code : output.source,
            ]),
          )
          this.emitFile({ type: 'asset', fileName: 'strom-web.json', source: webManifest(files) })
        },
      },
      async writeBundle({ dir }, bundle) {
        if (media && verifyCopy && dir && bundle['index.html']) await verifyWebAssets(project, dir)
      },
      transformIndexHtml() {
        return media ? [{ tag: 'meta', attrs: { name: 'strom-assets', content: media.id } }] : []
      },
    },
  ],
  server: {
    watch: { ignored: ['**/renders/**', '**/test-results/**', '**/.cache/**'] },
  },
  build: {
    target: 'es2022',
    // Keep survey data cacheable across changes to the city renderer. The
    // dynamic import of the city loads both files with its module preload.
    rolldownOptions: {
      input: ['index.html', 'entdecken/index.html'],
      output: {
        codeSplitting: {
          groups: [
            { name: 'grafenberg-relief', test: /\/src\/grafenberg\/relief\.json$/ },
            { name: 'grafenberg-fahrbahn', test: /\/src\/grafenberg\/shoulders\.json$/ },
            { name: 'grafenberg-wald', test: /\/src\/grafenberg\/wood\.json$/ },
            { name: 'grafenberg-umgebung', test: /\/src\/grafenberg\/sites\.json$/ },
            { name: 'seentour-relief', test: /\/src\/paderborn\/lake-relief\.json$/ },
            { name: 'seentour-umgebung', test: /\/src\/paderborn\/lake-sites\.json$/ },
            { name: 'paderborn-relief', test: /\/src\/paderborn\/relief\.json$/ },
            { name: 'paderborn-umgebung', test: /\/src\/paderborn\/(buildings|trees|streets)\.json$/ },
            { name: 'berliner-kreuzungen', test: /\/src\/eichkamp\/paving\.json(?:\?raw)?$/ },
            { name: 'berliner-wald', test: /\/src\/grunewald\/stands\.csv(?:\?raw)?$/ },
            { name: 'berliner-relief', test: /\/src\/havel-terrain\/contours\.ts$/ },
            { name: 'stadtgrundrisse', test: /\/src\/city\/rhine\.json$/ },
            { name: 'stadtfassaden', test: /\/src\/city\/(?:fronts|occlusion)\.json$/ },
          ],
        },
      },
    },
    chunkSizeWarningLimit: 1100,
  },
  test: {
    include: ['src/**/*.test.ts', 'tests/**/*.test.{ts,mjs}', 'tools/**/*.test.ts'],
    maxWorkers: 2,
  },
})
