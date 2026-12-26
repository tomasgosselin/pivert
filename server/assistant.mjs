import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  validSnapshot,
  validActivity,
  sharingMode,
  rememberedAnswer,
  maxContext,
  maxHistory,
  maxQuestion,
} from '../src/assistant-data.ts'
import { assistantStore, rememberSeconds } from './assistant-store.mjs'
import { conversations } from './conversations.mjs'
import { pili } from './pili.mjs'
import { validRouter } from './networks.mjs'
import { SshError } from './ssh-keys.mjs'
import { authorization, opaque, openAI, PublicError, ExpiredSession } from './openai.mjs'

// The legacy registration file contains metadata only. Never put tokens here.
export function registrations(dir = join(homedir(), '.pve-manager')) {
  const file = join(dir, 'chatgpt.json')
  async function save(record) {
    await mkdir(dir, { recursive: true, mode: 0o700 })
    const temp = file + '.' + randomUUID() + '.tmp'
    await writeFile(temp, JSON.stringify(record), { mode: 0o600, flag: 'wx' })
    await rename(temp, file)
  }
  async function load() {
    try {
      const record = JSON.parse(await readFile(file, 'utf8'))
      if (
        !/^urn:uuid:[0-9a-f-]{36}$/.test(record.host) ||
        (record.client != null &&
          (!/^[\w.-]{1,256}$/.test(record.client) || !/^[\w-]{43}$/.test(record.subject)))
      )
        throw Error()
      return record
    } catch (e) {
      if (e.code === 'ENOENT') return null
      throw new PublicError('Inscription locale illisible. Vérifie ~/.pve-manager/chatgpt.json.', 500)
    }
  }
  return { save, load }
}
const message = (error) =>
  error instanceof SshError
    ? error.message === 'locked'
      ? 'Le coffre est verrouillé. Déverrouille-le dans cet onglet.'
      : 'L’accès au nœud ou à la sélection a changé. Reconnecte le profil SSH et actualise l’inventaire.'
    : error?.name === 'TimeoutError'
      ? 'Délai de réponse dépassé. La lecture est incomplète.'
      : error instanceof PublicError
        ? error.message
        : 'Connexion à OpenAI impossible. Vérifie le réseau et réessaie.'
async function read(req) {
  if (req.headers['content-type'] !== 'application/json') throw new PublicError('JSON attendu.', 415)
  const chunks = []
  let length = 0
  for await (const chunk of req) {
    if ((length += chunk.length) > 512 * 1024)
      throw new PublicError('Message volumineux. Réduis le contexte.', 413)
    chunks.push(chunk)
  }
  let body
  try {
    body = JSON.parse(Buffer.concat(chunks).toString())
  } catch {
    throw new PublicError('JSON illisible.')
  }
  if (!body || typeof body !== 'object' || Array.isArray(body))
    throw new PublicError('Requête invalide.')
  return body
}

const validScope = (scope) => typeof scope === 'string' && /^[a-f0-9]{64}$/.test(scope)
function askPayload(
  { question, model, history, context, language, eco, activity, scope, proxmox, includeHistory },
  session,
) {
  if (
    typeof question !== 'string' ||
    !question.trim() ||
    question.length > maxQuestion ||
    !session.models?.some((m) => m.slug === model) ||
    !Array.isArray(history) ||
    history.length > maxHistory ||
    history.length % 2 ||
    !history.every(
      (h, i) =>
        h?.role === (i % 2 ? 'assistant' : 'user') &&
        typeof h.content === 'string' &&
        h.content.length <= 6000,
    ) ||
    (context !== null && (!validSnapshot(context) || JSON.stringify(context).length > maxContext)) ||
    (activity !== undefined && !validActivity(activity)) ||
    (proxmox !== undefined && typeof proxmox !== 'boolean') ||
    (includeHistory !== undefined && typeof includeHistory !== 'boolean') ||
    (scope !== undefined && !validScope(scope))
  )
    throw new PublicError('Vérifie la question, le modèle et la carte à partager.')
  return {
    question: question.toWellFormed(),
    model,
    history: history.map(({ role, content }) => ({ role, content: content.toWellFormed() })),
    context,
    activity,
    proxmox,
    language: language === 'en' ? 'en' : 'fr',
    eco: eco === true,
  }
}

const prefix = '/api/assistant/'
const lifetime = 8 * 3600 * 1000
// Local, single-user service. Each login is attached to one HttpOnly browser session.
// Only the private investigation route receives scoped reads and plan preparation.
export function makeAssistant({ provider = openAI(), registration = registrations(), storage } = {}) {
  const sessions = new Map()
  function drop(key) {
    const s = sessions.get(key)
    if (s) {
      clearTimeout(s.timer)
      s.request?.abort()
      s.temporary?.close()
      sessions.delete(key)
    }
  }
  function touch(key, s) {
    clearTimeout(s.timer)
    // Evict idle copies, including those whose browser cookie has been cleared.
    // Durable sessions are reopened by /session after the private launch gate.
    if (s.persisted) s.account.rotate = (renew) => storage.rotate(key, s.account, renew)
    s.timer = setTimeout(() => drop(key), s.account ? lifetime : 12 * 60 * 1000).unref()
    sessions.set(key, s)
  }
  // Temporary sessions use exactly the same scope and deletion rules,
  // without opening a file or writing any credentials to disk.
  function memory(key, s) {
    if (s.persisted) return storage
    if (!s.temporary) {
      s.temporary = assistantStore(':memory:')
      s.temporary.save(key, {})
    }
    return s.temporary
  }
  function preferences(key, s, source, body) {
    if (!source) throw new PublicError('Accès privé requis.', 403)
    const { profile, ct } = source
    const current = memory(key, s).sharing(key, profile)
    const { choice } = body
    if (choice === undefined) {
      if (!current) return { revision: '' }
      if (current.choice.only && ct(current.choice.only) !== current.target)
        return { revision: current.revision }
      return { revision: current.revision, choice: current.choice }
    }
    if (body.revision !== (current?.revision ?? ''))
      throw new PublicError('Le partage a changé dans une autre fenêtre. Vérifie les accès.', 409)
    if (
      !choice ||
      typeof choice !== 'object' ||
      !['enabled', 'plans', 'addresses', 'names'].every((k) => typeof choice[k] === 'boolean') ||
      (choice.sshOutput !== undefined && typeof choice.sshOutput !== 'boolean') ||
      !validRouter(choice.router) ||
      (choice.only !== undefined && (!ct(choice.only) || choice.router !== undefined)) ||
      Object.keys(choice).some(
        (k) => !['enabled', 'plans', 'addresses', 'names', 'only', 'router', 'sshOutput'].includes(k),
      )
    )
      throw new PublicError('Choix de partage invalide.')
    const value = { choice, revision: randomUUID(), target: ct(choice.only) }
    memory(key, s).sharing(key, profile, value)
    return { choice, revision: value.revision }
  }
  async function handler(req, res, origin, json, openChatGPT, reader, sharing) {
    const cookieName = 'pve_manager_' + (openChatGPT ? 'desktop' : new URL(origin).port)
    let key = req.headers.cookie
      ?.split(/;\s*/)
      .find((k) => k.startsWith(cookieName + '='))
      ?.slice(cookieName.length + 1)
    const cookie = (value, remember = false) =>
      res.setHeader(
        'Set-Cookie',
        cookieName +
          '=' +
          value +
          '; Path=' +
          prefix +
          (remember && !isCallback ? '; HttpOnly; SameSite=Strict' : '; HttpOnly; SameSite=Lax') +
          (value ? (remember ? '; Max-Age=' + rememberSeconds : '') : '; Max-Age=0'),
      )
    const path = req.url.slice(prefix.length)
    const isCallback = req.method === 'GET' && path.startsWith('callback?')
    const params = isCallback && new URL(req.url, origin).searchParams
    if (isCallback && openChatGPT) {
      // The Windows browser is separate from WebView2. Match only a pending
      // Desktop attempt initiated with the private launch capability. Never
      // give the callback browser a session or use any cookie it may carry.
      key = [...sessions].find(
        ([, candidate]) => candidate.pending?.desktop && candidate.pending.state === params.get('state'),
      )?.[0]
    }
    let s = sessions.get(key)
    if (isCallback) {
      const pending = s?.pending
      if (
        !pending ||
        pending.redirect !== origin + prefix + 'callback' ||
        pending.expires <= Date.now() ||
        params.get('state') !== pending.state ||
        (!params.get('code') && !params.has('error')) ||
        ['state', 'code', 'client_id', 'error'].some((k) => params.getAll(k).length > 1)
      ) {
        if (openChatGPT) return finish(false, false, 400)
        return json(400, {
          error: 'Retour invalide ou expiré. Reviens dans PiVErt pour recommencer.',
        })
      }
      s.pending = null
      s.verifying = true
      let success = false
      try {
        if (params.has('error')) throw new PublicError('Autorisation refusée ou annulée.')
        const account = await provider.exchange(pending, params)
        if (sessions.get(key) !== s || !s.verifying) {
          await provider.revoke(account)
          if (openChatGPT) return finish(false, s.language === 'en', 409)
          return json(409, { error: 'Connexion annulée.' })
        }
        const record = {
          host: s.host,
          client: account.client,
          subject: account.subject,
          welcome: s.welcome || account.enabled,
        }
        await registration.save(record)
        if (sessions.get(key) !== s || !s.verifying) {
          await provider.revoke(account)
          if (openChatGPT) return finish(false, s.language === 'en', 409)
          return json(409, { error: 'Connexion annulée.' })
        }
        // Desktop already has the fresh HttpOnly cookie from /connect.
        const next = pending.desktop ? key : opaque()
        const previous = s.account
        let persisted = false
        if (s.remember && account.enabled) {
          try {
            storage.save(next, account)
            persisted = true
          } catch {
            s.error = 'Stockage indisponible. Connexion temporaire sur ce poste.'
          }
        }
        drop(key)
        touch(next, {
          account,
          persisted,
          error: s.error,
          language: s.language,
          version: opaque(),
          welcome: record.welcome,
          showWelcome: account.enabled && !s.welcome,
        })
        if (!pending.desktop) cookie(next, persisted)
        success = true
        if (previous && previous.refresh !== account.refresh) void provider.revoke(previous)
      } catch (error) {
        s.error = message(error)
      } finally {
        s.verifying = false
      }
      if (pending.desktop) return finish(success, s.language === 'en')
      res.writeHead(303, { Location: prefix + 'return' })
      return res.end()
    }
    function finish(success, en, status = 200) {
      const nonce = opaque()
      res.writeHead(status, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy':
          "default-src 'none'; script-src 'nonce-" +
          nonce +
          "'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
      })
      return res.end(
        '<!doctype html><html lang="' +
          (en ? 'en' : 'fr') +
          '"><meta charset="utf-8"><title>PiVErt</title><body style="background:#10141b;color:#f6f7fa;font:17px system-ui;padding:10vw"><h1>PiVErt</h1><p>' +
          (en
            ? success
              ? 'ChatGPT account connected.'
              : 'Sign-in incomplete. Retry from PiVErt.'
            : success
              ? 'Compte ChatGPT connecté.'
              : 'Connexion non terminée. Relance la connexion depuis PiVErt.') +
          (en
            ? ' You can close this tab and return to PiVErt.'
            : ' Tu peux fermer cet onglet et revenir dans PiVErt.') +
          '</p><script nonce="' +
          nonce +
          '">history.replaceState(null,"","/");window.close()</script></body></html>',
      )
    }
    if (req.method === 'GET' && path === 'return')
      return finish(s?.account && !s.error, s?.language === 'en')
    if (req.headers['x-pve-request'] !== 'local') return json(403, { error: 'Requête refusée.' })
    if (req.method === 'GET' && path === 'session') {
      if (s?.pending && s.pending.expires <= Date.now()) {
        s.pending = null
        s.error = 'Connexion expirée. Réessaie.'
      }
      try {
        // Only resume through the personal-mode gate, never from the OAuth
        // callback browser or with the installation registration alone.
        if (!s && storage && typeof key === 'string' && /^[\w-]{43}$/.test(key)) {
          const account = storage.restore(key)
          if (account) {
            s = { account, persisted: true, version: opaque(), welcome: true }
          } else cookie('')
        }
        if (s?.persisted) {
          storage.touch(key)
          touch(key, s)
          cookie(key, true)
        }
        const { account: a } = s ?? {}
        return json(200, {
          canRemember: !!storage,
          persisted: !!s?.persisted,
          registered: !!a || !!(await registration.load())?.client,
          connected: !!a,
          enabled: !!a?.enabled,
          email: a?.email,
          version: s?.version,
          pending: !!(s?.pending || s?.verifying),
          welcome: !!s?.showWelcome,
          error: s?.error,
        })
      } catch (e) {
        if (key && storage && !s?.pending) {
          drop(key)
          cookie('')
          return json(200, {
            connected: false,
            canRemember: true,
            enabled: false,
            registered: true,
            error: 'Session locale indisponible. Reconnecte ton compte.',
          })
        }
        return json(500, { error: message(e) })
      }
    }
    if (req.method !== 'POST' || req.headers.origin !== origin)
      return json(403, { error: 'Origine refusée.' })
    try {
      const body = await read(req)
      if (path === 'connect') {
        if (s?.account?.enabled || s?.verifying || s?.request || s?.pending)
          throw new PublicError('Une connexion est déjà active.', 409)
        if (sessions.size >= 16 && !s)
          throw new PublicError('Trop de connexions locales en attente.', 429)
        let record = await registration.load()
        if (!record) {
          record = { host: 'urn:uuid:' + randomUUID() }
          await registration.save(record)
        }
        if (body.other === true && !s?.account) record = { host: record.host }
        if (s?.account)
          record = {
            host: record.host,
            client: s.account.client,
            subject: s.account.subject,
            welcome: s.welcome,
          }
        const { url, pending } = authorization(origin, record, !!s?.account)
        if (openChatGPT) pending.desktop = true
        const id = opaque()
        drop(key)
        const remember = !!storage && body.remember === true
        cookie(id, remember && !!pending.desktop)
        touch(id, {
          pending,
          remember,
          language: body.language === 'en' ? 'en' : 'fr',
          host: record.host,
          account: s?.account,
          version: s?.version,
          welcome: !!record.welcome,
        })
        if (openChatGPT) openChatGPT(url)
        return json(200, { url })
      }
      if (!s || sessions.get(key) !== s) throw new PublicError('Connecte ton compte ChatGPT.', 401)
      if (path === 'cancel') {
        s.pending = null
        s.verifying = false
        s.error = null
        if (!s.account) {
          drop(key)
          cookie('')
        }
        return json(200, { ok: true })
      }
      if (!s.account || s.version !== body.version)
        throw new PublicError('Le compte a changé. Vérifie la connexion.', 401)
      if (path === 'logout') {
        drop(key)
        cookie('')
        const revoked = provider.revoke(s.account)
        if (s.persisted) storage.forget(key)
        return json(200, { revoked: await revoked })
      }
      if (s.persisted) touch(key, s)
      if (path === 'sharing') {
        const source = sharing?.(body.access)
        const settings = preferences(key, s, source, body)
        // A pending review in a second tab must not survive revocation.
        // An operation already approved finishes its local checks in Activity.
        if (body.choice && s.requestProfile === source.profile) s.request?.abort()
        return json(200, settings)
      }
      if (path === 'welcome') {
        s.showWelcome = false
        return json(200, { ok: true })
      }
      if (!s.account.enabled || s.pending || s.verifying)
        throw new PublicError('Autorise l’utilisation de ton forfait dans ChatGPT.', 403)
      if (path === 'memory') {
        const { scope, action, id, revision } = body
        if (
          !validScope(scope) ||
          !['read', 'archives', 'new', 'resume', 'delete', 'clear', 'clearAll'].includes(action) ||
          (['resume', 'delete'].includes(action) && typeof id !== 'string')
        )
          throw new PublicError('Requête invalide.')
        const store = memory(key, s)
        const chat = conversations(store, key, scope)
        if (action === 'read') return json(200, chat.view())
        if (revision !== undefined && revision !== chat.revision)
          throw new PublicError(
            'Les discussions ont changé dans un autre onglet. Actualise la mémoire.',
            409,
          )
        if (action === 'archives') return json(200, { turns: chat.archivedTurns(), start: 0 })
        if (s.request) throw new PublicError('Une réponse est déjà en cours.', 409)
        if (action === 'clear' || action === 'clearAll') {
          store.clear(key, action === 'clear' ? scope : undefined)
          return json(200, conversations(store, key, scope).view())
        }
        if (action === 'new') chat.switchChat()
        else chat.switchChat(id, action === 'delete')
        return json(200, chat.view())
      }
      if (path === 'models') {
        if (body.refresh || !s.models || s.listedAt + 300000 < Date.now()) {
          s.listing ??= provider
            .models(s.account)
            .then((models) => {
              s.models = models
              s.listedAt = Date.now()
            })
            .finally(() => {
              s.listing = undefined
            })
          await s.listing
        }
        return json(200, { models: s.models })
      }
      const live = path === 'investigate' ? body.live : undefined
      if (path !== 'ask' && !live) throw new PublicError('Action inconnue.', 404)
      if (path === 'ask' && body.live !== undefined) throw new PublicError('Accès privé requis.', 403)
      const source = live && sharing?.(live.access)
      if (live && sharing) {
        const { choice, revision } = preferences(key, s, source, {})
        if (
          (revision || body.sharingRevision !== undefined) &&
          (!choice?.enabled ||
            body.sharingRevision !== revision ||
            (live.sshOutput === true && choice.sshOutput === false) ||
            ['names', 'addresses', 'plans', 'only', 'router'].some((k) => live[k] !== choice[k]))
        )
          throw new PublicError('Le partage a changé. Vérifie les accès avant de renvoyer.', 409)
      }
      if (s.request) throw new PublicError('Une réponse est déjà en cours.', 409)
      const input = askPayload(body, s)
      const chat = body.scope && conversations(memory(key, s), key, body.scope)
      if (chat && body.revision !== undefined && body.revision !== chat.revision)
        throw new PublicError('Le fil a changé dans un autre onglet. Relis-le avant de renvoyer.', 409)
      if (live?.only !== undefined && (input.context || input.activity))
        throw new PublicError('Partage incompatible avec la lecture limitée à un CT.', 403)
      const controller = new AbortController()
      s.request = controller
      s.requestProfile = source?.profile
      const stream = (event) => {
        if (res.destroyed || res.writableEnded) return
        if (!res.headersSent)
          res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8' })
        res.write(JSON.stringify(event) + '\n')
      }
      res.once('close', () => controller.abort())
      let tools
      try {
        let text = ''
        let savedAt, saved, revision
        const operations = []
        const sharing = sharingMode(input.context, input.activity, live)
        const recall = body.includeHistory !== false && body.fresh !== true
        if (!recall) input.history = []
        if (body.fresh === true) chat?.switchChat()
        const history =
          live?.sshOutput === true && chat && source?.profile
            ? memory(key, s).sshHistory(
                key,
                chat.location,
                source.profile,
                live,
                recall,
                controller.signal,
              )
            : undefined
        function save(answer) {
          if (!chat || sessions.get(key) !== s) return
          savedAt ??= Date.now()
          try {
            revision = chat.save({
              question: input.question,
              answer,
              at: savedAt,
              sharing,
              activity: input.activity,
              ...(operations.length && { operations, planProfile: source?.profile }),
              ct: tools?.reference(),
            })
            saved = true
          } catch {
            saved = false
          }
        }
        tools =
          live &&
          pili(
            reader,
            live,
            (observation) => {
              if (observation.type === 'reset') text = ''
              if (observation.type === 'outcome') {
                const { at, action, status, id, error, reason, phase, automatic } = observation.value
                operations.push({
                  at,
                  tool: observation.name,
                  action,
                  status,
                  id,
                  error,
                  reason,
                  phase,
                  automatic,
                })
                // The reply can still fail or be interrupted. The next message
                // must find what was done, even if this process stops here.
                save(
                  input.language === 'en'
                    ? 'Explanation interrupted. The PiVErt result was kept.'
                    : 'Explication interrompue. Le résultat de PiVErt a été conservé.',
                )
                return stream({
                  observation,
                  ...(saved && { turn: { at: savedAt, revision, ct: tools.reference() } }),
                })
              }
              stream({ observation })
            },
            history,
            recall && chat && !live.inspect ? chat.compatible(sharing) : [],
            source?.profile,
          )
        await provider.answer(
          s.account,
          input,
          controller.signal,
          (delta) => {
            text += delta
            stream({ delta })
          },
          tools,
        )
        if (controller.signal.aborted || sessions.get(key) !== s) return res.end()
        save(rememberedAnswer(text))
        stream({
          done: true,
          saved,
          revision,
          at: savedAt ?? Date.now(),
          ct: tools?.reference(),
          ...(tools?.outputSaveFailed && { outputSaveFailed: true }),
        })
        res.end()
      } finally {
        tools?.close()
        s.request = null
        s.requestProfile = undefined
      }
    } catch (error) {
      if (error instanceof ExpiredSession && s?.account && sessions.get(key) === s) {
        drop(key)
        if (s.persisted) storage.forget(key)
        if (!res.headersSent) cookie('')
      }
      if (res.destroyed || res.writableEnded) return
      const payload = { error: message(error) }
      if (res.headersSent) return res.end(JSON.stringify(payload) + '\n')
      return json(error instanceof PublicError ? error.status : 502, payload)
    }
  }
  handler.close = () => {
    for (const key of sessions.keys()) drop(key)
    storage?.close()
  }
  return handler
}
