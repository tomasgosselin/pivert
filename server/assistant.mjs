import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { validSnapshot, maxContext, maxHistory, maxQuestion } from '../src/assistant-data.ts'
import { authorization, opaque, openAI, PublicError, ExpiredSession } from './openai.mjs'

// Persist only registration metadata. OAuth credentials stay in this process.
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
  error instanceof PublicError
    ? error.message
    : 'Connexion à OpenAI impossible. Vérifie le réseau et réessaie.'
async function read(req) {
  if (req.headers['content-type'] !== 'application/json') throw new PublicError('JSON attendu.', 415)
  const chunks = []
  let length = 0
  for await (const chunk of req) {
    if ((length += chunk.length) > 192 * 1024)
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

function askPayload({ question, model, history, context, language, eco }, session) {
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
    (context !== null && (!validSnapshot(context) || JSON.stringify(context).length > maxContext))
  )
    throw new PublicError('Vérifie la question, le modèle et la carte à partager.')
  return {
    question,
    model,
    history: history.map(({ role, content }) => ({ role, content })),
    context,
    language: language === 'en' ? 'en' : 'fr',
    eco: eco === true,
  }
}

const prefix = '/api/assistant/'
const lifetime = 8 * 3600 * 1000
// Local, single-user service. Each login is attached to one HttpOnly browser session.
// No tool calls, inventory access or SSH dependency from this handler.
export function makeAssistant({ provider = openAI(), registration = registrations() } = {}) {
  const sessions = new Map()
  function drop(key) {
    const s = sessions.get(key)
    if (s) {
      clearTimeout(s.timer)
      s.request?.abort()
      sessions.delete(key)
    }
  }
  function touch(key, s) {
    clearTimeout(s.timer)
    s.timer = setTimeout(() => drop(key), s.account ? lifetime : 12 * 60 * 1000).unref()
    sessions.set(key, s)
  }
  return async function handler(req, res, origin, json, openChatGPT) {
    const cookieName = 'pve_manager_' + new URL(origin).port
    let key = req.headers.cookie
      ?.split(/;\s*/)
      .find((k) => k.startsWith(cookieName + '='))
      ?.slice(cookieName.length + 1)
    const cookie = (value) =>
      res.setHeader(
        'Set-Cookie',
        cookieName +
          '=' +
          value +
          '; Path=' +
          prefix +
          '; HttpOnly; SameSite=Lax' +
          (value ? '' : '; Max-Age=0'),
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
    const s = sessions.get(key)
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
        drop(key)
        touch(next, {
          account,
          language: s.language,
          version: opaque(),
          welcome: record.welcome,
          showWelcome: account.enabled && !s.welcome,
        })
        if (!pending.desktop) cookie(next)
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
        const { account: a } = s ?? {}
        return json(200, {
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
        cookie(id)
        touch(id, {
          pending,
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
        return json(200, { revoked: await provider.revoke(s.account) })
      }
      if (path === 'welcome') {
        s.showWelcome = false
        return json(200, { ok: true })
      }
      if (!s.account.enabled || s.pending || s.verifying)
        throw new PublicError('Autorise l’utilisation de ton forfait dans ChatGPT.', 403)
      if (path === 'models') {
        s.models = await provider.models(s.account)
        return json(200, { models: s.models })
      }
      if (path !== 'ask') throw new PublicError('Action inconnue.', 404)
      if (s.request) throw new PublicError('Une réponse est déjà en cours.', 409)
      const input = askPayload(body, s)
      const controller = new AbortController()
      s.request = controller
      const stream = (event) => {
        if (res.destroyed || res.writableEnded) return
        if (!res.headersSent)
          res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8' })
        res.write(JSON.stringify(event) + '\n')
      }
      res.once('close', () => controller.abort())
      try {
        await provider.answer(s.account, input, controller.signal, (delta) => stream({ delta }))
        stream({ done: true })
        res.end()
      } finally {
        s.request = null
      }
    } catch (error) {
      if (res.destroyed || res.writableEnded) return
      if (error instanceof ExpiredSession && s?.account && sessions.get(key) === s) {
        drop(key)
        if (!res.headersSent) cookie('')
      }
      const payload = { error: message(error) }
      if (res.headersSent) return res.end(JSON.stringify(payload) + '\n')
      return json(error instanceof PublicError ? error.status : 502, payload)
    }
  }
}
