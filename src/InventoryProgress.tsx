import { useEffect, useState } from 'react'
import { l } from './locale.ts'
import './inventory-progress.css'

// The collector returns the whole report at once. Show elapsed time without
// inferring a percentage from a previous inventory or from a timeout.
export function InventoryProgress({ compact = false }: { compact?: boolean }) {
  const [seconds, tick] = useState(0)
  useEffect(() => {
    const start = performance.now()
    const timer = window.setInterval(() => tick(Math.floor((performance.now() - start) / 1000)), 1000)
    return () => window.clearInterval(timer)
  }, [])
  const label = l('Lecture de l’inventaire SSH', 'Reading SSH inventory')
  return (
    <div className={compact ? 'inventory-progress compact' : 'inventory-progress'}>
      <div role="progressbar" aria-label={label} />
      <small>
        {!compact && label + ' · '}
        <span role="timer">{seconds} s</span>
      </small>
    </div>
  )
}
