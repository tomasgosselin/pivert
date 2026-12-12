import { useEffect, useState } from 'react'
import { api } from './library.ts'
import { Notice, Shell } from './ui.tsx'
import { l, language } from './locale.ts'
import type { Project } from './projects.ts'

type Model = { name: string; model: string; origin: string; local: boolean }
export function Advice({ projects }: { projects: Project[] }) {
  const [models, set] = useState<Model[]>([])
  const [dialog, open] = useState(false)
  const [selection, pick] = useState<string[]>([])
  const [model, choose] = useState(0)
  const [task, change] = useState('compare')
  const [input, preview] = useState<{ rev: number }[]>()
  const [busy, block] = useState(false)
  const [error, warn] = useState(false)
  const [answer, show] = useState('')
  useEffect(() => {
    api<Model[]>('advice')
      .then(set)
      .catch(() => set([]))
  }, [])
  const options = {
    compare: l('Comparer les hôtes', 'Compare hosts'),
    changes: l('Expliquer les changements', 'Explain changes'),
    optimize: l('Optimiser les ressources', 'Optimize resources'),
    documentation: l('Rédiger la documentation', 'Write documentation'),
    network: l('Concevoir le réseau', 'Plan network'),
    compatibility: l('Examiner la compatibilité', 'Check compatibility'),
    migration: l('Préparer une migration', 'Plan migration'),
  }
  if (!models.length) return null
  async function run() {
    block(true)
    warn(false)
    try {
      if (!input) preview(await api('advice/preview', 'POST', { ids: selection }))
      else {
        const reply = await api<{ text: string }>('advice/ask', 'POST', {
          ids: selection,
          model,
          task,
          lang: language,
          revs: input.map((item) => item.rev),
          confirm: true,
        })
        show(reply.text)
      }
    } catch {
      warn(true)
      preview(undefined)
    } finally {
      block(false)
    }
  }
  return (
    <>
      <button
        className="secondary"
        disabled={!projects.length}
        onClick={() => {
          open(true)
          preview(undefined)
          show('')
          pick(projects.slice(0, 12).map((p) => p.id))
        }}
      >
        {l('Analyse IA', 'AI analysis')}
      </button>
      {dialog && (
        <Shell wide title={l('Analyse du parc', 'Fleet analysis')} onClose={() => open(false)}>
          <div className="pv-stack">
            <div className="pv-fields">
              <label>
                {l('Modèle', 'Model')}
                <select
                  value={model}
                  disabled={busy}
                  onChange={(e) => {
                    choose(Number(e.target.value))
                    preview(undefined)
                    show('')
                  }}
                >
                  {models.map((m, i) => (
                    <option key={i} value={i}>
                      {m.name} · {m.model}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {l('Objectif', 'Goal')}
                <select
                  disabled={busy}
                  value={task}
                  onChange={(e) => {
                    change(e.target.value)
                    show('')
                  }}
                >
                  {Object.entries(options).map(([v, n]) => (
                    <option key={v} value={v}>
                      {n}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <Notice>
              {models[model].origin} ·{' '}
              {models[model].local
                ? l('Service local', 'Local service')
                : l('Service externe', 'External service')}{' '}
              ·{' '}
              {l(
                'Vérifie les données avant envoi. Les réponses sont consultatives.',
                'Review data before sending. Answers are advisory.',
              )}
            </Notice>
            <div>
              {projects.map((p) => (
                <label className="pv-check" key={p.id}>
                  <input
                    disabled={busy}
                    type="checkbox"
                    checked={selection.includes(p.id)}
                    onChange={(e) => {
                      pick(
                        e.target.checked ? [...selection, p.id] : selection.filter((id) => id !== p.id),
                      )
                      preview(undefined)
                      show('')
                    }}
                  />
                  {selection.includes(p.id) ? 'P' + (selection.indexOf(p.id) + 1) + ' · ' : ''}
                  {p.name}
                </label>
              ))}
            </div>
            {input && <pre className="pv-command">{JSON.stringify(input, null, 2)}</pre>}
            {error && (
              <Notice error>
                {l(
                  'Analyse indisponible. Vérifie le fournisseur ou réduis la sélection.',
                  'Analysis unavailable. Check provider or reduce selection.',
                )}
              </Notice>
            )}
            <button
              className="primary"
              disabled={busy || !selection.length || selection.length > 12}
              onClick={run}
            >
              {input ? l('Envoyer au modèle', 'Send to model') : l('Voir les données', 'Preview data')}
            </button>
            {answer && <pre className="pv-command">{answer}</pre>}
          </div>
        </Shell>
      )}
    </>
  )
}
