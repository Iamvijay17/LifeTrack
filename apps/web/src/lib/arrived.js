/**
 * Resolves once every file behind `part` has been downloaded; the import() after it takes them from the browser's cache. For parts that are tried again
 * after a failed download: Chrome remembers a failed import() for as long as the page is open and never asks the server for that file again, while a plain
 * fetch can be repeated. The lists are written into index.html by the build (`later` in scripts/first-load.js); in development there are none.
 */
export async function arrived(part) {
  const table = JSON.parse(document.getElementById('lt-preload')?.textContent || 'null')
  await Promise.all(
    (table?.later?.[part] ?? []).map(async (i) => {
      const url = `/${table.files[i]}`
      const r = await fetch(url, { priority: 'low' }).catch(() => null)
      // The words are the ones browsers use for this, so that it counts as a failed download and not as a fault of the app (isChunkError).
      if (!r?.ok) throw new Error(`Failed to fetch dynamically imported module: ${url}`)
      await r.arrayBuffer() // all of it, not only its headers
    }),
  )
}
