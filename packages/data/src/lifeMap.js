// The life map: where its items stand and how they are linked. What may be linked is decided in @lifetrack/core/lifeMap; the database enforces the same.
import { checkLink, isNodeKey } from '@lifetrack/core/lifeMap'
import { CONFLICT_KEYS } from '@lifetrack/constants/schema'
import { AppError } from './errors'

export function createLifeMapApi(store) {
  /** Remember where a node was left. One saved place per node (the database enforces it), so dragging is an upsert. */
  async function saveMapPosition(nodeKey, x, y) {
    if (!isNodeKey(nodeKey) || !Number.isFinite(x) || !Number.isFinite(y)) throw new AppError('That position cannot be saved.')
    return store.upsert('life_map_positions', { node_key: nodeKey, x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 }, { onConflict: CONFLICT_KEYS.life_map_positions })
  }

  /** Save many positions at once (an auto-arrange). */
  async function saveMapPositions(entries) {
    const rows = entries.filter((e) => isNodeKey(e.key) && Number.isFinite(e.x) && Number.isFinite(e.y)).map((e) => ({ node_key: e.key, x: Math.round(e.x * 10) / 10, y: Math.round(e.y * 10) / 10 }))
    if (!rows.length) return []
    return store.upsert('life_map_positions', rows, { onConflict: CONFLICT_KEYS.life_map_positions })
  }

  /** Forget every saved position, so the next draw lays the map out afresh. Links and items are untouched. */
  async function resetMapLayout() {
    const ids = store.peek('life_map_positions').map((p) => p.id)
    if (ids.length) await store.removeMany('life_map_positions', ids)
    return ids.length
  }

  /**
   * Connect two nodes: `from` contributes to `to`. The map's own rules decide (no self-link, no repeat, no reverse duplicate, no loop); the
   * database enforces the first three again, so two devices cannot create a duplicate.
   */
  async function linkNodes(map, from, to, label = '') {
    const problem = checkLink(map, from, to)
    if (problem) throw new AppError(problem)
    return store.insert('life_map_links', { from_key: from, to_key: to, label: String(label).trim().slice(0, 60) })
  }

  /** Swap the direction of a drawn link. Done as delete + insert so the unique key never collides with itself. */
  async function reverseLink(linkId) {
    const l = store.peek('life_map_links').find((x) => x.id === linkId)
    if (!l) throw new AppError('That link no longer exists.')
    await store.remove('life_map_links', linkId)
    try {
      return await store.insert('life_map_links', { from_key: l.to_key, to_key: l.from_key, label: l.label })
    } catch (e) {
      await store.insert('life_map_links', { from_key: l.from_key, to_key: l.to_key, label: l.label }).catch(() => {}) // put it back
      throw e
    }
  }

  return { saveMapPosition, saveMapPositions, resetMapLayout, linkNodes, reverseLink }
}
