import { useState } from 'react'
import {
  Box,
  Download,
  FileCode2,
  Layers,
  Package,
  Play,
  RotateCw,
  ScrollText,
  Search,
  Square,
} from 'lucide-react'
import { l } from './locale.ts'
import { Notice } from './ui.tsx'
import type { Docker, Operation, ComposeProject } from './containers-client.ts'

type Tab = 'containers' | 'images' | 'projects'
type Props = {
  data: Docker
  confirm: (operation: Operation, label: string, resource: string) => void
  edit: (project: ComposeProject, file: number) => void
  logs: (id: string, name: string) => void
}
export function DockerLists({ data, confirm, edit, logs }: Props) {
  const [tab, select] = useState<Tab>('containers')
  const [query, search] = useState('')
  const [reference, enter] = useState('')
  const filter = (text: string) => text.toLowerCase().includes(query.trim().toLowerCase())
  const pull = (image: string) =>
    confirm({ action: 'pull', image }, l('Télécharger l’image', 'Pull image'), image)
  const tabs = [
    ['containers', Box, l('Conteneurs', 'Containers')],
    ['images', Package, 'Images'],
    ['projects', Layers, 'Compose'],
  ] as const
  const containers = data.containers.filter((c) =>
    filter([c.name, c.image, c.state, c.project, c.service, c.ports].join(' ')),
  )
  const images = data.images.filter((i) => filter(i.repo + ':' + i.tag + ' ' + i.id))
  const projects = data.projects.filter((p) => filter(p.name + ' ' + p.dir))
  const empty = { containers, images, projects }[tab].length === 0
  return (
    <>
      <div className="ct-filters split">
        <div className="adm-tabs">
          {tabs.map(([key, Icon, name]) => (
            <button
              key={key}
              aria-pressed={tab === key}
              onClick={() => {
                select(key)
                search('')
              }}
            >
              <Icon size={15} />
              {name}
              <span>{data[key].length}</span>
            </button>
          ))}
        </div>
        <label className="search-field">
          <Search size={16} />
          <input
            aria-label={l('Filtrer Docker', 'Filter Docker')}
            type="search"
            value={query}
            onChange={(event) => search(event.target.value)}
            placeholder={l('Filtrer…', 'Filter…')}
          />
        </label>
      </div>
      {tab === 'containers' &&
        containers.map((c) => {
          const active = c.state === 'running' || c.state === 'restarting'
          const stopped = c.state === 'exited' || c.state === 'created'
          return (
            <article className="ct-row" key={c.id}>
              <div className="ct-info">
                <h3>
                  <span className={'tag ' + (active ? 'teal' : 'neutral')}>
                    <i />
                    {c.state === 'running'
                      ? l('En marche', 'Running')
                      : c.state === 'exited'
                        ? l('Arrêté', 'Exited')
                        : c.state}
                  </span>
                  {c.name}
                </h3>
                <code>{c.image}</code>
                <small>{[c.project, c.service, c.status, c.ports].filter(Boolean).join(' · ')}</small>
              </div>
              <div className="actions">
                <button className="link" onClick={() => logs(c.id, c.name)}>
                  <ScrollText size={15} />
                  Logs
                </button>
                {active && (
                  <button
                    className="secondary"
                    onClick={() =>
                      confirm(
                        { action: 'container-restart', container: c.id },
                        l('Redémarrer le conteneur', 'Restart container'),
                        c.name,
                      )
                    }
                  >
                    <RotateCw size={14} />
                    {l('Redémarrer', 'Restart')}
                  </button>
                )}
                {active && (
                  <button
                    className="secondary"
                    onClick={() =>
                      confirm(
                        { action: 'container-stop', container: c.id },
                        l('Arrêter le conteneur', 'Stop container'),
                        c.name,
                      )
                    }
                  >
                    <Square size={13} />
                    {l('Arrêter', 'Stop')}
                  </button>
                )}
                {stopped && (
                  <button
                    className="secondary"
                    onClick={() =>
                      confirm(
                        { action: 'container-start', container: c.id },
                        l('Démarrer le conteneur', 'Start container'),
                        c.name,
                      )
                    }
                  >
                    <Play size={14} />
                    {l('Démarrer', 'Start')}
                  </button>
                )}
              </div>
            </article>
          )
        })}
      {tab === 'images' && (
        <>
          <form
            className="ct-pull actions"
            onSubmit={(event) => {
              event.preventDefault()
              pull(reference.trim())
            }}
          >
            <input
              placeholder="nginx:alpine"
              aria-label={l('Image à télécharger', 'Image to pull')}
              value={reference}
              onChange={(event) => enter(event.target.value)}
              spellCheck={false}
              autoComplete="off"
              maxLength={512}
              required
            />
            <button className="primary" disabled={!reference.trim()}>
              <Download size={15} />
              {l('Pull par nom', 'Pull by name')}
            </button>
          </form>
          {images.map((i) => (
            <article className="ct-row" key={i.id + i.repo + ':' + i.tag}>
              <div className="ct-info">
                <h3>
                  {i.repo}
                  <span className="tag blue">{i.tag}</span>
                </h3>
                <small>
                  <code title={i.id}>{i.id.replace(/^sha256:/, '').slice(0, 12)}</code> · {i.size} ·{' '}
                  {i.created}
                </small>
              </div>
              {i.pullable && (
                <button className="secondary" onClick={() => pull(i.repo + ':' + i.tag)}>
                  <Download size={15} />
                  Pull
                </button>
              )}
            </article>
          ))}
        </>
      )}
      {tab === 'projects' && (
        <>
          {!data.compose && (
            <Notice>
              {l(
                'Le module docker compose est indisponible dans ce CT.',
                'The docker compose plugin is unavailable inside this CT.',
              )}
            </Notice>
          )}
          {projects.map((p) => (
            <article className="ct-row" key={p.key}>
              <div className="ct-info">
                <h3>
                  {p.name}
                  <span className="tag neutral">
                    {p.count}{' '}
                    {p.count === 1 ? l('conteneur', 'container') : l('conteneurs', 'containers')}
                  </span>
                </h3>
                {p.files.length ? (
                  p.files.map((path, index) => (
                    <button
                      key={index}
                      className="link"
                      disabled={!data.compose}
                      onClick={() => edit(p, index)}
                    >
                      <FileCode2 size={15} />
                      {l('Modifier', 'Edit')} · {path}
                    </button>
                  ))
                ) : (
                  <small>
                    {l(
                      'Chemins Compose absents, contradictoires ou hors du dossier du projet.',
                      'Compose paths missing, inconsistent or outside the project folder.',
                    )}
                  </small>
                )}
              </div>
              {!!data.compose && !!p.files.length && (
                <div className="actions">
                  <button
                    className="secondary"
                    onClick={() =>
                      confirm({ action: 'compose-pull', project: p.key }, 'Compose · Pull', p.name)
                    }
                  >
                    <Download size={15} />
                    Pull
                  </button>
                  <button
                    className="secondary"
                    onClick={() =>
                      confirm({ action: 'compose-up', project: p.key }, 'Compose · Up -d', p.name)
                    }
                  >
                    <Play size={14} />
                    Up
                  </button>
                  <button
                    className="secondary"
                    onClick={() =>
                      confirm({ action: 'compose-restart', project: p.key }, 'Compose · Restart', p.name)
                    }
                  >
                    <RotateCw size={14} />
                    {l('Redémarrer', 'Restart')}
                  </button>
                  <button
                    className="secondary"
                    onClick={() =>
                      confirm({ action: 'compose-stop', project: p.key }, 'Compose · Stop', p.name)
                    }
                  >
                    <Square size={13} />
                    {l('Arrêter', 'Stop')}
                  </button>
                </div>
              )}
            </article>
          ))}
        </>
      )}
      {empty && (
        <p className="ct-empty">
          {query
            ? l('Aucun résultat pour ce filtre.', 'No results for this filter.')
            : tab === 'projects'
              ? l(
                  'Aucun projet Compose identifié parmi les conteneurs de ce CT.',
                  'No Compose projects found among the containers in this CT.',
                )
              : tab === 'images'
                ? l('Aucune image locale.', 'No local images.')
                : l('Aucun conteneur Docker.', 'No Docker containers.')}
        </p>
      )}
    </>
  )
}
