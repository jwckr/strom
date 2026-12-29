import { runnerImport } from 'vite'
import { writeFile } from 'node:fs/promises'
const {
  module: { brochure },
} = await runnerImport('./tools/entdecken/brochure.ts')
await writeFile(
  new URL('../../entdecken/routes.json', import.meta.url),
  JSON.stringify(brochure(), null, 2) + '\n',
)
