// Only skip requests when the build found no optional ride data at all.
// The survey tools and tests supply their own files independently of Vite.
export const baseOnly = import.meta.env?.STROM_BASE_ONLY === true
