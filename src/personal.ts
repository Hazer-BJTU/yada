import { character, type Character } from '../artwork/pack.ts'
import { restoreCharacter, type SavedCharacter } from '../artwork/legacy.ts'

// The original single-picture set lives at the same key. Convert it in
// memory and only persist the library when the user applies a change.
export function localCharacters(entry?: {
  packs?: SavedCharacter[]
  pictures?: Record<string, string>
}): Character[] {
  if (Array.isArray(entry?.packs)) return entry.packs.map(restoreCharacter)
  if (!entry?.pictures?.idle) return []
  const poses = Object.fromEntries(Object.keys(entry.pictures).map((key) => [key, key]))
  const pack = character(
    {
      version: 1,
      id: 'personal',
      name: '本机形象',
      styles: { original: { name: '原图', poses } },
    },
    new Map(Object.entries(entry.pictures)),
  )
  return [pack]
}

export function library(packs?: Character[]) {
  return new Promise<Character[]>((resolve, reject) => {
    const open = indexedDB.open('companion-pictures', 1)
    open.onupgradeneeded = () => open.result.createObjectStore('art')
    open.onerror = () => reject(Error('无法打开本机形象库'))
    open.onsuccess = () => {
      const db = open.result
      try {
        const tx = db.transaction('art', packs ? 'readwrite' : 'readonly')
        const store = tx.objectStore('art')
        const request = packs ? store.put({ packs }, 'current') : store.get('current')
        tx.oncomplete = () => {
          try {
            resolve(packs ?? localCharacters(request.result))
          } catch (e) {
            reject(e)
          }
        }
        tx.onabort = () => reject(Error(packs ? '形象保存失败，请检查磁盘空间' : '读取本机形象失败'))
      } catch (e) {
        reject(e)
      } finally {
        db.close()
      }
    }
  })
}
