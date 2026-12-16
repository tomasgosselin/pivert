import { randomBytes } from 'node:crypto'
import { call, completed, sse, finalText } from './pili-fixture.mjs'

// Only prior tool results may supply the name. Never use the fixture,
// conversation summary or a second SSH command as the source.
export function recallShell(body) {
  const outputs = body.input
    .filter((i) => i.type === 'function_call_output')
    .map((i) => JSON.parse(i.output))
  const last = outputs.at(-1)
  if (!last) return sse([completed([call('list_ssh_outputs', { page: 1 })])])
  if (last.results) {
    const row = last.results.find((r) => r.phase === 'command' && r.stream === 'stderr' && r.exit === 4)
    if (!row) return finalText('Erreur introuvable.')
    return sse([
      completed([call('read_ssh_output', { ref: row.ref, offset: 0, search: 'unit renamed' })]),
    ])
  }
  const unit = last.matches?.[0]?.text.match(/Unit renamed to (jobs-\w+\.service)/)?.[1]
  return finalText(unit ? 'Ancien diagnostic retrouvé. ' + unit : 'Résultat indisponible.')
}

// No process is spawned. A loopback SSH server receives the actual exec
// requests from the application and simulates a different service each run.
export function shellFixture() {
  const service = 'worker-' + randomBytes(5).toString('hex') + '.service'
  const steps = [
    {
      effect: 'Recharger ' + service + ' et vérifier son état.',
      command: "systemctl reload '" + service + "'",
      verify: 'systemctl is-active ' + service,
      expected: 'active',
    },
    {
      effect: 'Activer ce service au démarrage.',
      command: 'unit=' + service + '\nsystemctl enable "$unit"',
      verify: 'systemctl is-enabled --quiet ' + service,
      expected: null,
    },
  ]
  const scripts = steps.flatMap((s) => [s.command, s.verify])
  const wire = scripts.map((s) => "/bin/bash -e -o pipefail -c '" + s.split("'").join("'\\''") + "'")
  const executed = []
  const lab = {
    service,
    steps,
    executed,
    wire,
    configure(f) {
      const previous = f.state.service
      f.state.service = (cmd, input) => {
        if (cmd === '/bin/cat /proc/sys/kernel/hostname') return [f.state.host + '\n']
        if (!cmd.startsWith('/bin/bash ')) return previous?.(cmd, input)
        const index = wire.indexOf(cmd)
        executed.push(cmd)
        if (index < 0 || input) return ['', 128]
        if (lab.failAt === index) return ['local-response', lab.code]
        if (index === 1) return [lab.wrong ? 'inactive\n' : 'active\n']
        return [index === 0 ? 'local-response\n' : '']
      }
    },
    respond(body) {
      if (
        !body.tools ||
        (body.input.at(-1).type === 'function_call_output' &&
          JSON.parse(body.input.at(-1).output).action === 'ssh_commands')
      )
        return finalText(
          JSON.parse(body.input.at(-1).output).status === 'verified'
            ? 'Les deux contrôles SSH ont réussi.'
            : 'Le plan SSH est arrêté.',
        )
      return sse([completed([call('prepare_ssh', { steps })])])
    },
  }
  return lab
}

// Only the SSH server knows the new unit. The next proposal is derived from
// the filtered error in the actual Responses request, never from test state.
export function adaptiveShellFixture(mode = 'tail') {
  const replacement = 'jobs-' + randomBytes(6).toString('hex') + '.service'
  const executed = []
  const first = {
    effect: 'Recharger le service de traitement.',
    command: 'systemctl reload jobs.service',
    verify: 'systemctl is-active jobs.service',
    expected: 'active',
  }
  const propose = (step) => sse([completed([call('prepare_ssh', { steps: [step] })])])
  return {
    replacement,
    executed,
    configure(f) {
      const previous = f.state.service
      f.state.stderr =
        'Looking up service\n' +
        'Progress\n'.repeat(650) +
        'Unit renamed to ' +
        replacement +
        '\nPASSWORD=never-transmit\n' +
        (mode === 'tail' ? '' : 'Progress\n'.repeat(650) + 'No active alias\n')
      f.state.service = (cmd, input) => {
        if (cmd === '/bin/cat /proc/sys/kernel/hostname') return [f.state.host + '\n']
        if (!cmd.startsWith('/bin/bash ')) return previous?.(cmd, input)
        executed.push(cmd)
        if (cmd.endsWith("'" + first.command + "'")) return ['Alias no longer registered\n', 4]
        if (cmd.endsWith("'systemctl reload " + replacement + "'")) return ['reload complete\n']
        if (cmd.endsWith("'systemctl is-active " + replacement + "'")) return ['active\n']
        return ['', 128]
      }
    },
    respond(body) {
      const outputs = body.input
        .filter((item) => item.type === 'function_call_output')
        .map((item) => JSON.parse(item.output))
      if (!outputs.length) return propose(first)
      const last = outputs.at(-1)
      if (last.status === 'cancelled') return finalText('Suite annulée.')
      if (!outputs[0].output) return finalText('Sorties non partagées.')
      if (last.output?.[0].verify?.stdout === 'active\n' && last.status === 'verified')
        return finalText('Le service renommé est actif.')
      const command = outputs[0].output[0].command
      if (body.tools) {
        const text = last.matches?.[0]?.text ?? last.text ?? command.stderr
        const unit = text?.match(/Unit renamed to (jobs-\w+\.service)/)?.[1]
        if (unit && command.stdout?.includes('Alias no longer registered'))
          return propose({
            ...first,
            effect: 'Le service a changé de nom. Recharger ' + unit + '.',
            command: 'systemctl reload ' + unit,
            verify: 'systemctl is-active ' + unit,
          })
        const ref = command.more?.stderr?.ref
        if (ref && (outputs.length === 1 || last.next)) {
          return sse([
            completed([
              call('read_ssh_output', {
                ref,
                offset: last.next ?? 0,
                search: mode === 'page' ? null : 'unit renamed',
              }),
            ]),
          ])
        }
      }
      return finalText('Données manquantes.')
    },
  }
}
