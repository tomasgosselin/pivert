import { useState, type ReactNode } from 'react'
import { ArrowDown, ArrowUp, Check, GripVertical, ListOrdered, RotateCcw } from 'lucide-react'
import { l } from './locale.ts'
import { useUI } from './ui.tsx'

// Local display ranks only. Keep host names, fingerprints, bridge names and
// guest labels out of browser storage. Never use these hashes as identities.
function rankKey(text: string) {
  let hash = 0xcbf29ce484222325n
  for (let i = 0; i < text.length; i++)
    hash = BigInt.asUintN(64, (hash ^ BigInt(text.charCodeAt(i))) * 0x100000001b3n)
  return hash.toString(36)
}

type Order = Record<string, string[]>

function readOrder(key: string): Order {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? '{}')
    if (saved && !Array.isArray(saved) && typeof saved === 'object') return saved
  } catch {
    // Ordering works for the open view even if browser storage is disabled.
  }
  return {}
}

export function useTopologyOrder(scope: string) {
  const { notify } = useUI()
  const storage = 'pivert.topology.' + rankKey(scope)
  const [order, setOrder] = useState(() => readOrder(storage))
  const [editing, edit] = useState(false)

  function save(next: Order) {
    setOrder(next)
    try {
      if (Object.keys(next).length) localStorage.setItem(storage, JSON.stringify(next))
      else localStorage.removeItem(storage)
    } catch {
      notify(l('Ordre valable pour cette vue uniquement.', 'Order applies to this view only.'))
    }
  }

  // Start with the current inventory in natural order. A saved position can
  // never create a missing card or place it on a different network.
  function list<T>(group: string, items: T[], key: (item: T) => string) {
    const id = rankKey(storage + '/' + group)
    const saved = order[id]
    if (!editing && !Array.isArray(saved)) return { items }
    const ranks = new Map(Array.isArray(saved) ? saved.map((v, i) => [v, i]) : [])
    const rows = items.map((item) => {
      const ref = rankKey(id + '/' + key(item))
      return { item, ref, rank: ranks.get(ref) ?? ranks.size }
    })
    if (ranks.size) rows.sort((a, b) => a.rank - b.rank)
    return {
      items: rows.map((row) => row.item),
      controls:
        editing && rows.length > 1
          ? {
              type: 'application/x-pivert-order-' + id,
              length: rows.length,
              refAt: (i: number) => rows[i].ref,
              move(ref: string, to: number) {
                const from = rows.findIndex((row) => row.ref === ref)
                if (from < 0 || to < 0 || to >= rows.length || from === to) return
                const next = rows.map((row) => row.ref)
                next.splice(to, 0, ...next.splice(from, 1))
                save({ ...order, [id]: next })
              },
            }
          : undefined,
    }
  }

  const toggle = (
    <button className="secondary" aria-pressed={editing} onClick={() => edit(!editing)}>
      {editing ? <Check size={15} /> : <ListOrdered size={15} />}
      {editing ? l('Terminé', 'Done') : l('Réorganiser', 'Reorder')}
    </button>
  )
  const hint = editing && (
    <div className="split inv-order-hint">
      <small>
        {l(
          'Glisse les réseaux ou les invités d’un même réseau, ou utilise les flèches. Seul l’affichage change.',
          'Drag networks or guests within a network, or use the arrows. Only the display order changes.',
        )}
      </small>
      <button className="link" disabled={!Object.keys(order).length} onClick={() => save({})}>
        <RotateCcw size={14} /> {l('Ordre automatique', 'Automatic order')}
      </button>
    </div>
  )
  return { list, editing, toggle, hint }
}

export function TopologyItem({
  network,
  controls,
  label,
  index,
  children,
}: {
  network?: boolean
  controls?: {
    type: string
    length: number
    refAt: (index: number) => string
    move: (ref: string, to: number) => void
  }
  label: string
  index: number
  children: ReactNode
}) {
  const [over, highlight] = useState(false)
  const earlier = l('Avancer ', 'Move earlier · ') + label
  const later = l('Reculer ', 'Move later · ') + label
  return (
    <div
      className={network ? 'pv-host' : 'pv-guest'}
      draggable={!!controls}
      data-over={!!controls && over}
      onDragStart={(event) => {
        if (!controls) return
        event.dataTransfer.effectAllowed = 'move'
        event.dataTransfer.setData(controls.type, controls.refAt(index))
      }}
      onDragOver={(event) => {
        if (!controls || !event.dataTransfer.types.includes(controls.type)) return
        event.preventDefault()
        highlight(true)
      }}
      onDragLeave={() => highlight(false)}
      onDrop={(event) => {
        highlight(false)
        if (!controls || !event.dataTransfer.types.includes(controls.type)) return
        event.preventDefault()
        controls.move(event.dataTransfer.getData(controls.type), index)
      }}
    >
      {controls && <GripVertical size={15} />}
      {children}
      {controls && (
        <span className="inv-order">
          <button
            className="icon-btn"
            title={earlier}
            aria-label={earlier}
            disabled={!index}
            onClick={() => controls.move(controls.refAt(index), index - 1)}
          >
            <ArrowUp size={15} />
          </button>
          <button
            className="icon-btn"
            title={later}
            aria-label={later}
            disabled={index === controls.length - 1}
            onClick={() => controls.move(controls.refAt(index), index + 1)}
          >
            <ArrowDown size={15} />
          </button>
        </span>
      )}
    </div>
  )
}
