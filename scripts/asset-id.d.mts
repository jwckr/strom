export function installedAssets(
  project: string,
  directory?: string,
): Promise<{ id: string; missingScenes: string[]; baseOnly: boolean }>
export function webManifest(files: Record<string, string | Uint8Array>): string
type WebProgram = Map<string, { digest: string; stamp: string }>
export function fileStamp(info: import('node:fs').Stats): string
export function verifyWebProgram(directory: string, previous?: WebProgram): WebProgram
export function verifyWebAssets(project: string, directory: string): Promise<WebProgram>
export function parseIndex(text: string): { name: string; sha256: string }[]
