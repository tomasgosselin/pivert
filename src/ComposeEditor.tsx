import { useState, useEffect, type FormEvent } from 'react'
import { CheckCircle2, FileCheck, Save } from 'lucide-react'
import { l } from './locale.ts'
import { Shell, Notice } from './ui.tsx'
import { sshRequest } from './ssh-client.ts'
import { ct, ctError, type Document, type FileRef, type Target } from './containers-client.ts'

export type EditorFile = FileRef & Document & { path: string; name: string }

export function ComposeEditor({
  target,
  file,
  close,
}: {
  target: Target
  file: EditorFile
  close: () => void
}) {
  const [original, remember] = useState<Document>(file)
  const [value, edit] = useState(file.content)
  const [error, fail] = useState('')
  const [result, report] = useState('')
  const [busy, work] = useState(false)
  const [locked, lock] = useState(false)
  const dirty = value !== original.content
  useEffect(() => {
    if (!dirty) return
    const bridge = (window as Window & { chrome?: { webview?: { postMessage: (s: string) => void } } })
      .chrome?.webview
    bridge?.postMessage('compose-dirty')
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = true
    }
    window.addEventListener('beforeunload', warn)
    return () => {
      window.removeEventListener('beforeunload', warn)
      bridge?.postMessage('compose-clean')
    }
  }, [dirty])
  function dismiss() {
    if (
      !busy &&
      (!dirty ||
        confirm(
          l('Abandonner les modifications du fichier Compose ?', 'Discard changes to the Compose file?'),
        ))
    )
      close()
  }
  async function unlock(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const password = new FormData(event.currentTarget).get('password')
    event.currentTarget.reset()
    work(true)
    try {
      await sshRequest('unlock', { password })
      lock(false)
      fail('')
    } catch (e) {
      fail(ctError(e))
    } finally {
      work(false)
    }
  }
  async function check(save: boolean) {
    if (busy) return
    if (
      save &&
      !confirm(
        l(
          'Valider puis remplacer ce fichier dans le CT ? Une copie de sauvegarde sera créée. Les services resteront inchangés.',
          'Validate and replace this file in the CT? A backup will be created. Running services will stay unchanged.',
        ) +
          '\nCT ' +
          target.id +
          ' · ' +
          file.path,
      )
    )
      return
    work(true)
    fail('')
    report('')
    try {
      const content = original.content.includes('\r\n') ? value.replace(/\r?\n/g, '\r\n') : value
      const result = await ct<{ version: string; backup: string }>(target, {
        action: save ? 'save' : 'validate',
        content,
        version: original.version,
        file: file.file,
        project: file.project,
        confirmed: save,
      })
      if (save) {
        remember({ version: result.version, content })
        edit(content)
        report(
          l(
            'Enregistré. Pour appliquer les changements, lance « Up ». Sauvegarde · ',
            'Saved. Run “Up” to apply changes. Backup · ',
          ) + result.backup,
        )
      } else
        report(
          l('Configuration validée par Docker Compose.', 'Docker Compose validated the configuration.'),
        )
    } catch (e) {
      let message = ctError(e)
      if ((e as Error).message === 'locked') lock(true)
      if ((e as Error).message === 'composeInvalid') {
        const { parseDocument } = await import('yaml')
        const line = parseDocument(value).errors[0]?.linePos?.[0]?.line
        if (line) message += l(' Erreur YAML à la ligne ', ' YAML error on line ') + line + '.'
      }
      fail(message)
    } finally {
      work(false)
    }
  }
  return (
    <Shell
      wide
      title={l('Modifier le fichier Compose', 'Edit Compose file')}
      kicker={'CT ' + target.id + ' · ' + file.name}
      onClose={dismiss}
      footer={
        <>
          <button className="secondary" disabled={busy} onClick={dismiss}>
            {l('Fermer', 'Close')}
          </button>
          <div className="actions">
            <button
              className="secondary"
              disabled={busy || locked || !value.trim()}
              onClick={() => void check(false)}
            >
              <FileCheck size={15} />
              {l('Vérifier', 'Validate')}
            </button>
            <button
              className="primary"
              disabled={busy || locked || !dirty || !value.trim()}
              onClick={() => void check(true)}
            >
              <Save size={15} />
              {l('Enregistrer', 'Save')}
            </button>
          </div>
        </>
      }
    >
      <div className="ct-editor">
        <div className="split">
          <code>{file.path}</code>
          <small>
            {value.split('\n').length} {l('lignes', 'lines')}{' '}
            {dirty ? ' · ' + l('Modifié', 'Modified') : ''}
          </small>
        </div>
        <textarea
          aria-label={l('Fichier Compose', 'Compose file')}
          value={value}
          disabled={busy || locked}
          spellCheck={false}
          autoCorrect="off"
          autoComplete="off"
          autoCapitalize="off"
          wrap="off"
          maxLength={262144}
          onChange={(event) => {
            edit(event.target.value)
            report('')
            fail('')
          }}
        />
        {error && <Notice error>{error}</Notice>}
        {locked && (
          <form className="actions" onSubmit={unlock}>
            <label>
              {l('Phrase du coffre', 'Vault passphrase')}
              <input
                name="password"
                type="password"
                autoComplete="off"
                minLength={14}
                maxLength={512}
                required
              />
            </label>
            <button className="secondary" disabled={busy}>
              {l('Déverrouiller', 'Unlock')}
            </button>
          </form>
        )}
        {busy && <p role="status">{l('Vérification en cours…', 'Validating…')}</p>}
        {result && (
          <p role="status" className="ct-result">
            <CheckCircle2 size={15} /> {result}
          </p>
        )}
        <small>
          {l(
            'Ce fichier peut contenir des secrets. PiVErt ne l’ajoute ni au projet ni aux exports.',
            'This file may contain secrets. PiVErt keeps it out of projects and exports.',
          )}
        </small>
      </div>
    </Shell>
  )
}
