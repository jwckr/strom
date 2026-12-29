export { installedAssets, parseIndex } from './asset-id.mjs'

type Asset = { name: string; sha256: string }
export function inspect(directory: string, records: Asset[]): Promise<Asset[]>
