import { fakeOpenAI } from './fake-openai.mjs'
import { ctFixture } from './ct-fixture.mjs'
import { makeServer } from '../server/app.mjs'
import { assistantStore } from '../server/assistant-store.mjs'
import { randomUUID } from 'node:crypto'

export function sse(events) {
  const data = Buffer.from(
    events.map((e) => 'event: ' + e.type + '\r\ndata: ' + JSON.stringify(e) + '\r\n\r\n').join(''),
  )
  return new Response(
    new ReadableStream({
      start(controller) {
        for (let i = 0; i < data.length; i += 9) controller.enqueue(data.subarray(i, i + 9))
        controller.close()
      },
    }),
    { headers: { 'Content-Type': 'text/event-stream' } },
  )
}
export const completed = (output) => ({
  type: 'response.completed',
  response: { status: 'completed', output },
})
export const call = (name, args) => ({
  type: 'function_call',
  name,
  namespace: 'pivert',
  call_id: randomUUID(),
  arguments: JSON.stringify(args),
  status: 'completed',
})
export const finalText = (delta) => sse([{ type: 'response.output_text.delta', delta }, completed([])])
// An approved plan can leave tools available. Decide from its actual result.
export function planResult(body) {
  const last = body.input.at(-1)
  if (last.type !== 'function_call_output') return
  const value = JSON.parse(last.output)
  if (value.status && !value.retry && (value.action || !body.tools)) return value
}
export function transcript(body) {
  const outputs = body.input.filter((i) => i.type === 'function_call_output')
  if (outputs.length === 0) {
    const item = call('list_guests', {})
    return sse([
      {
        type: 'response.output_item.added',
        output_index: 1,
        item: { ...item, arguments: '', status: 'in_progress' },
      },
      { type: 'response.function_call_arguments.delta', output_index: 1, delta: '{' },
      { type: 'response.function_call_arguments.delta', output_index: 1, delta: '}' },
      { type: 'response.output_item.done', output_index: 1, item },
      completed([{ type: 'reasoning', encrypted_content: 'opaque-reasoning' }, item]),
    ])
  }
  if (outputs.length === 1) {
    const guests = JSON.parse(outputs[0].output).guests
    return sse([
      completed(guests.filter((g) => g.kind === 'CT').map((g) => call('inspect_ct', { id: g.id }))),
    ])
  }
  const first = JSON.parse(outputs[1].output)
  return finalText(
    'CT ' +
      first.id +
      ' · ' +
      first.os?.id +
      ' ' +
      first.os?.version +
      ' · ' +
      first.docker?.containers?.[0]?.image,
  )
}
export async function piliFixture(firewallRequest, { protector, idleMs } = {}) {
  const mock = await fakeOpenAI()
  mock.config.respond = transcript
  const f = await ctFixture({
    idleMs,
    app: (options) =>
      makeServer({
        ...options,
        sshOptions: { ...options.sshOptions, firewallRequest, protector },
        assistant: mock.handler(assistantStore(options.sshOptions.directory)),
        updateCheck: async () => ({}),
      }),
  })
  const { state } = f
  state.engine = 'running'
  state.custom = (cmd) => {
    if (cmd.includes('/etc/os-release'))
      return ['ID=debian\nVERSION_ID="12"\nPRETTY_NAME="private-setting"\n']
    if (cmd.includes('systemctl list-units'))
      return (
        state.services ?? [
          'systemd\npostgresql.service loaded active running private-setting\nredis.service loaded inactive dead danger\ninvalid.token.service loaded active running secret\n',
        ]
      )
    if (cmd.includes('/proc/[0-9]*/comm')) return [state.engine + '\n']
  }
  return { ...f, mock }
}
