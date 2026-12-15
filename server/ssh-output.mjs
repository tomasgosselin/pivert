// The tab sees a local preview. The model can only inspect a separate copy
// filtered before any cut, so a page boundary cannot remove a secret's label.
const previewBytes = 4096
const localText = (s) => s.replace(/\r\n/g, '\n').replace(/(?![\n\t])[\p{Cc}\p{Cf}]/gu, '�')

function preview(output) {
  if (output.length <= previewBytes) return output.toString()
  const head = output.subarray(0, previewBytes / 2).toString()
  const tail = output.subarray(-previewBytes / 2).toString()
  const end = head.lastIndexOf('\n')
  const start = tail.indexOf('\n')
  return (
    head.slice(0, end < 0 ? head.length : end) + '\n[…]\n' + (start < 0 ? '' : tail.slice(start + 1))
  )
}

export function localPreview({ stdout, stderr, exit, incomplete }) {
  return {
    exit,
    stdout: localText(preview(stdout)),
    stderr: localText(preview(stderr)),
    truncated: incomplete || stdout.length > previewBytes || stderr.length > previewBytes,
    ...(incomplete && { incomplete: true }),
  }
}

const hidden = '[masqué]'
const sensitive =
  /pass(?:word|wd|phrase)|mot de passe|secret|credential|(?:api|access|private|signing|auth)[_ .-]?key|token|ticket|csrf|cookie|authorization|bearer\s|(?:^|\W)(?:pwd|psk|pin|passwd|key|auth|session|signature|otp|totp|community)\s*['"]?\s*[:=]|(?:ssh-(?:rsa|ed25519)|ecdsa-sha2|SHA256:)|:\/\/[^\s/]+@|\b(?:sk|ghp|gho|github_pat|xox[baprs])[-_]|(?:^|\s)[^\s:]+:\$[A-Za-z0-9]+\$|[a-z0-9+/_-]{40,}/i
const address =
  /(?:\d{1,3}\.){3}\d{1,3}(?:\/\d{1,2})?|(?:[\da-f]{2}[:-]){5}[\da-f]{2}|(?:[\da-f]{0,4}:){2,7}[\da-f]{0,4}(?:\/\d{1,3})?/gi
const networkName = /\b(?:vmbr|vnet|bond|enp|eno|ens|eth|tap|veth|fwbr|fwln|fwpr)[\w.-]*\d[\w.-]*\b/gi

function filterFor(reading, policy) {
  const names = [reading.node, ...reading.guests.values().map((g) => g.name), ...reading.bridges]
  const privateFields = [
    reading.profile.identity,
    reading.profile.hostKey,
    reading.profile.user + '@' + reading.profile.host,
    ...(!policy.names ? [reading.profile.host, ...names] : []),
  ].filter(Boolean)
  const mask = privateFields.length
    ? new RegExp(
        '(?<![\\w-])(?:' +
          [...new Set(privateFields)]
            .sort((a, b) => b.length - a.length)
            .map((part) => RegExp.escape(part))
            .join('|') +
          ')(?![\\w-])',
        'gi',
      )
    : undefined
  return (raw) => {
    let block = false
    const lines = []
    // Bound the number of array entries even for millions of short lines.
    const blocks = []
    for (let start = 0, end; start <= raw.length; start = end + 1) {
      end = raw.indexOf('\n', start)
      if (end < 0) end = raw.length
      let line = raw.slice(start, end)
      if (/-----BEGIN /i.test(line)) block = true
      if (block || sensitive.test(line) || line.includes('�')) {
        if (lines.at(-1) !== hidden) lines.push(hidden)
        if (/-----END /i.test(line)) block = false
      } else {
        if (mask) line = line.replace(mask, hidden)
        if (!policy.names) line = line.replace(networkName, hidden)
        if (!policy.addresses) line = line.replace(address, hidden)
        lines.push(line)
      }
      if (lines.length >= 16384) {
        blocks.push(lines.join('\n'))
        lines.length = 0
      }
    }
    if (lines.length) blocks.push(lines.join('\n'))
    return blocks.join('\n')
  }
}

export const sshPageTool = [
  'read_ssh_output',
  'Relis localement une sortie SSH filtrée de cette demande, sans exécution ni clic. Prends ref dans more.stdout ou more.stderr. Avec search=null, lis une page à partir de offset. Sinon recherche le texte littéral sans distinction de casse et lis les passages autour des occurrences. Pour continuer, reprends next avec la même recherche. next=null indique la fin.',
  {
    ref: { type: 'string', description: 'Référence du flux, par exemple S1.' },
    offset: { type: 'integer', description: 'Position dans le texte filtré. Commence à 0.' },
    search: {
      type: ['string', 'null'],
      description: 'Texte à retrouver (1 à 128 caractères), ou null.',
    },
  },
]

export function validSshPage(args) {
  return !!(
    args &&
    typeof args === 'object' &&
    !Array.isArray(args) &&
    Object.keys(args).length === 3 &&
    typeof args.ref === 'string' &&
    /^S[1-9]\d{0,6}$/.test(args.ref) &&
    Number.isSafeInteger(args.offset) &&
    args.offset >= 0 &&
    (args.search === null ||
      (typeof args.search === 'string' &&
        args.search.trim() &&
        args.search.length <= 128 &&
        !/[\p{Cc}\p{Cf}\p{Cs}]/u.test(args.search)))
  )
}

// Offsets are indices into the filtered string. Never split a surrogate pair.
function boundary(text, i) {
  return i > 0 && i < text.length && /[\uDC00-\uDFFF]/.test(text[i]) ? i - 1 : i
}

// One instance per investigation, across its approved plans and refreshed
// readers. No global handles, disk files, remote reads or raw buffers.
export function sshPages(capacity = 32 * 1024 * 1024) {
  const entries = new Map()
  let serial = 0,
    size = 0,
    closed = false
  return {
    get available() {
      return entries.size > 0
    },
    save(text) {
      const bytes = Buffer.byteLength(text)
      if (closed || bytes > capacity) return { unavailable: true }
      while (size + bytes > capacity) {
        const oldest = entries.keys().next().value
        size -= entries.get(oldest).bytes
        entries.delete(oldest)
      }
      const ref = 'S' + ++serial
      entries.set(ref, { text, bytes })
      size += bytes
      return { ref, length: text.length }
    },
    has(ref) {
      return entries.has(ref)
    },
    close() {
      closed = true
      entries.clear()
      size = 0
    },
    read({ ref, offset, search }) {
      const entry = entries.get(ref)
      if (!entry) return { ref, error: 'ssh_output_unavailable' }
      const { text } = entry
      if (offset > text.length) return { ref, length: text.length, error: 'ssh_output_offset' }
      const start = boundary(text, offset)
      const result = { ref, length: text.length, offset: start, next: null }
      if (search === null) {
        const end = boundary(text, Math.min(start + 4096, text.length))
        result.text = text.slice(start, end)
        if (end < text.length) result.next = end
        return result
      }
      const query = new RegExp(RegExp.escape(search), 'giu')
      query.lastIndex = start
      result.matches = []
      for (let match; (match = query.exec(text));) {
        if (result.matches.length === 6) {
          result.next = match.index
          break
        }
        // Keep the hit in view even with many very short log lines.
        const before = text.slice(Math.max(0, match.index - 240), match.index)
        const after = text.slice(query.lastIndex, query.lastIndex + 240)
        const from = boundary(text, match.index - before.split('\n').slice(-5).join('\n').length)
        const to = boundary(text, query.lastIndex + after.split('\n').slice(0, 5).join('\n').length)
        result.matches.push({ offset: from, text: text.slice(from, to) })
        // Nearby occurrences are already visible in this excerpt.
        query.lastIndex = Math.max(query.lastIndex, to - search.length + 1)
      }
      return result
    },
  }
}

export function sshOutput(reading, policy, pages) {
  const filter = filterFor(reading, policy)
  const steps = []
  function remember(stream, key, clean) {
    stream.truncated = true
    stream.more ??= {}
    stream.more[key] = pages.save(clean)
  }
  return {
    capture(index, phase, raw) {
      const step = (steps[index - 1] ??= { index })
      const stream = (step[phase] = {})
      if (raw.incomplete) stream.incomplete = stream.truncated = true
      for (const key of ['stdout', 'stderr']) {
        if (!raw[key]?.length) continue
        let text = localText(raw[key].toString())
        // A stopped capture can end in the middle of a sensitive field.
        if (raw.incomplete) text = text.slice(0, text.lastIndexOf('\n') + 1)
        const clean = filter(text)
        if (clean !== text) stream.filtered = true
        if (Buffer.byteLength(clean) > previewBytes) {
          remember(stream, key, clean)
          stream[key] = preview(Buffer.from(clean))
        } else if (clean) stream[key] = clean
      }
    },
    result() {
      // Prioritise the last diagnostic. A short stream displaced by the plan
      // budget is just as retrievable as a long one with a missing middle.
      let budget = 32 * 1024
      for (const step of steps.toReversed()) {
        for (const stream of [step.verify, step.command]) {
          if (!stream) continue
          for (const key of ['stderr', 'stdout']) {
            if (!stream[key]) continue
            const bytes = Buffer.byteLength(JSON.stringify(stream[key]))
            if (bytes <= budget) budget -= bytes
            else {
              if (!stream.more?.[key]) remember(stream, key, stream[key])
              delete stream[key]
            }
          }
        }
      }
      for (const step of steps) {
        for (const stream of [step.command, step.verify]) {
          for (const [key, { ref }] of Object.entries(stream?.more ?? {})) {
            if (!pages.has(ref)) stream.more[key] = { unavailable: true }
          }
        }
      }
      return steps
    },
  }
}
