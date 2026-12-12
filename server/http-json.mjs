// The caller owns authorization, provider-specific limits and response validation.
export async function fetchJSON(send, url, init, { timeout, maxBytes }) {
  const res = await send(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(timeout) })
  if (!res.ok || !res.body) {
    await res.body?.cancel()
    throw new Error('Remote request failed')
  }
  const chunks = []
  let length = 0
  for await (const chunk of res.body) {
    length += chunk.byteLength
    if (length > maxBytes) throw new Error('Remote response too large')
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks).toString())
}
