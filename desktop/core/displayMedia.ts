// Invoked only when Electron cannot present the OS sharing picker.
export async function selectCaptureSource<T>(
  authorized: () => boolean,
  list: () => Promise<T[]>,
  choose: (sources: T[]) => Promise<number | null>,
): Promise<T | null> {
  if (!authorized()) return null
  const sources = await list()
  if (!sources.length || !authorized()) return null
  const index = await choose(sources)
  return index !== null && authorized() ? sources[index] ?? null : null
}
