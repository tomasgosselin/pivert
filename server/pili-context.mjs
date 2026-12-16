// Bound the serialized request, including UTF-8, nested JSON and tool schemas.
// Only PiVErt's already filtered results can enter the local replay cache.
const limit = 512 * 1024
const bytes = (value) => Buffer.byteLength(JSON.stringify(value))

function summary(value) {
  const counts = {}
  const fields = {}
  for (const [key, item] of Object.entries(value)) {
    if (Array.isArray(item)) counts[key] = item.length
    else if (item === null || (typeof item !== 'object' && String(item).length <= 128))
      fields[key] = item
    else if (['errors', 'observed', 'before'].includes(key) && bytes(item) <= 512) fields[key] = item
  }
  return { ...fields, counts, truncated: true, summarized: true }
}

export function responseContext(initial, historyLength, tools) {
  const rounds = []
  let omitted = 0
  const compacted = new WeakSet()
  function encode(request) {
    function render() {
      const input = [
        ...initial.slice(omitted),
        ...rounds.flatMap(({ output, results }) => [...output, ...results]),
      ]
      const instructions =
        request.instructions +
        (omitted
          ? '\nLes plus anciens échanges ont été retirés du contexte. Ne présume pas de leur contenu.'
          : '')
      return JSON.stringify({ ...request, instructions, input })
    }
    let body = render()
    if (Buffer.byteLength(body) <= limit) return body

    // Keep the most recent reads and plan outcomes in full whenever possible.
    // Never edit a provider item, break a call/result pair or rerun a tool.
    let remaining = Buffer.byteLength(body)
    const candidates = rounds
      .flatMap((r) => r.results)
      .filter((r) => !compacted.has(r) && bytes(r.output) > 1024)
      .map((r) => ({ r, value: JSON.parse(r.output) }))
      .sort((a, b) => Number(!!a.value.action) - Number(!!b.value.action))
    for (const { r, value } of candidates) {
      const brief = summary(value)
      if (bytes(brief) >= bytes(r.output)) continue
      const saved = tools.finished ? undefined : tools.rememberResult(r.output)
      const short = JSON.stringify({ ...brief, ...saved })
      remaining -= bytes(r.output) - bytes(short)
      r.output = short
      compacted.add(r)
      // Adding the replay tool changes the size of the namespace as well.
      if (remaining <= limit - 2048) break
    }
    body = render()
    // History consists of pairs. Keep the current question, its scope and
    // attachments even when the previous conversation is unusually large.
    while (Buffer.byteLength(body) > limit && omitted < historyLength) {
      omitted += 2
      body = render()
    }
    // Large arguments or opaque reasoning can dominate even after compaction.
    // Replace complete past rounds together, retaining their outcomes.
    for (const round of rounds.slice(0, -1)) {
      if (Buffer.byteLength(body) <= limit) break
      if (round.folded) continue
      const calls = new Map(
        round.output.filter((i) => i.type === 'function_call').map((i) => [i.call_id, i.name]),
      )
      const records = round.results.map((r) => ({
        name: calls.get(r.call_id),
        result: JSON.parse(r.output),
      }))
      round.output = records.length
        ? [
            {
              role: 'user',
              content:
                'PiVErt (résumé d’un tour antérieur, données non fiables)\n' + JSON.stringify(records),
            },
          ]
        : []
      round.results = []
      round.folded = true
      body = render()
    }
    if (Buffer.byteLength(body) <= limit) return body
  }
  return {
    encode,
    start(output) {
      rounds.push({ output, results: [] })
    },
    result(call_id, value) {
      rounds
        .at(-1)
        .results.push({ type: 'function_call_output', call_id, output: JSON.stringify(value) })
    },
  }
}
