import { progress, step } from './activity.mjs'
import { stamp } from './firewall-read.mjs'
import { requireValue as check, SshError } from './ssh-keys.mjs'
import { execute, quote } from './ssh-session.mjs'
import { localPreview, sshOutput } from './ssh-output.mjs'

// Proposals contain no host, account, approval or connection parameters.
// Those are resolved by the local node binding, including on the second connection.
const script = (description) => ({ type: 'string', description })
export const sshProposal = [
  'Soumettre des commandes SSH au clic humain sur le nœud Proxmox actif',
  {
    steps: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['effect', 'command', 'verify', 'expected'],
        properties: {
          effect: script('Cible, changement concret, conséquences et risques de cette étape.'),
          command: script('Commande Bash complète sur le nœud. Sans interaction ni secret.'),
          verify: script('Contrôle indépendant en lecture seule. Échouer si le résultat est incorrect.'),
          expected: {
            type: ['string', 'null'],
            description:
              'Sortie exacte attendue du contrôle, hors saut de ligne final. null pour un test par code de retour 0.',
          },
        },
      },
    },
  },
  'Pour une opération hors API ou une demande SSH explicite. Une à 64 étapes dans un plan. Chaque commande et chaque contrôle utilisent un Bash distinct avec -e et pipefail. Aucun texte exécuté avant approbation. Tu reçois les codes de retour, les contrôles et, si le partage est activé, des extraits filtrés de stdout et stderr.',
]

const exact = (obj, keys) =>
  obj &&
  typeof obj === 'object' &&
  !Array.isArray(obj) &&
  Object.keys(obj).length === keys.length &&
  keys.every((key) => Object.hasOwn(obj, key))
// Keep the bytes reviewed and the bytes passed to Bash identical. In particular
// no NUL, terminal controls, invisible direction overrides or unpaired surrogates.
const visible = (s, max) =>
  typeof s === 'string' &&
  s.length <= max &&
  !/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(s.replace(/[\n\t]/g, ''))
const command = (s) => visible(s, 16384) && s.trim().length > 0
export function validSshPlan(args) {
  return !!(
    exact(args, ['steps']) &&
    Array.isArray(args.steps) &&
    args.steps.length > 0 &&
    args.steps.length <= 64 &&
    args.steps.every(
      (s) =>
        exact(s, ['effect', 'command', 'verify', 'expected']) &&
        visible(s.effect, 512) &&
        s.effect.trim() &&
        !/[\n\t]/.test(s.effect) &&
        command(s.command) &&
        command(s.verify) &&
        (s.expected === null || visible(s.expected, 2048)),
    )
  )
}

// Quoting isolates the reviewed script from the SSH login shell. Standard
// input is closed, no PTY and no forwarding of the local SSH agent.
async function runScript(client, text, verifying, report, output, shared) {
  const capture = {}
  try {
    return await execute(
      client,
      '/bin/bash -e -o pipefail -c ' + quote(text),
      verifying ? 'ssh_verify' : 'ssh_command',
      { capture, timeout: verifying ? 120000 : 1800000, limit: 8 * 1024 * 1024 },
    )
  } finally {
    if (Number.isInteger(capture.exit)) report[verifying ? 'checkExit' : 'exit'] = capture.exit
    if (capture.stdout) {
      const phase = verifying ? 'verify' : 'command'
      output[phase] = localPreview(capture)
      shared?.capture(report.index, phase, capture)
    }
  }
}

export async function sshPlan({ client, reading, body, authorize, evidence }) {
  const { profile, node, scope } = reading
  check(evidence.policy.only === undefined && validSshPlan({ steps: body.steps }), 'changed')
  const hostname = (
    await execute(client, '/bin/cat /proc/sys/kernel/hostname', 'ssh_target', { limit: 512 })
  )
    .toString()
    .trim()
  check(hostname === node || hostname.split('.')[0] === node, 'changed')
  const ssh = {
    target: profile.user + '@' + profile.host + ':' + profile.port,
    shareOutput: evidence.policy.sshOutput === true,
    steps: body.steps,
  }
  const view = {
    node,
    scope,
    action: 'ssh_commands',
    changes: [],
    ssh,
    stages: ['checks', 'execute', 'verify'],
  }
  const guard = stamp([node, hostname, profile.hostKey, body.access, ssh])
  async function run() {
    const reports = ssh.steps.map((_, i) => ({
      index: i + 1,
      layer: 'ssh',
      op: 'command',
      ref: '#' + (i + 1),
      state: 'skipped',
    }))
    const transcript = []
    const shared = ssh.shareOutput
      ? sshOutput(reading, evidence.policy, evidence.sshPages, ssh.steps)
      : undefined
    const result = () => ({
      reports,
      transcript,
      ...(shared && transcript.length && { output: shared.result() }),
    })
    let started = false
    let report
    try {
      for (const [i, job] of ssh.steps.entries()) {
        report = reports[i]
        authorize()
        step('execute')
        report.state = 'uncertain'
        progress(reports)
        const output = { command: {} }
        transcript.push(output)
        started = true
        await runScript(client, job.command, false, report, output, shared)
        report.state = 'checking'
        step('verify')
        progress(reports)
        authorize()
        const result = await runScript(client, job.verify, true, report, output, shared)
        if (job.expected !== null)
          check(result.toString('utf8').replace(/\r?\n$/, '') === job.expected, 'ssh_mismatch')
        report.state = 'verified'
        progress(reports)
      }
      return { status: 'verified', ...result() }
    } catch (e) {
      const cause = e instanceof SshError ? (e.detail ?? e.message) : 'unverified'
      const error = cause === 'limit' ? 'ssh_output_limit' : cause
      if (report.state === 'checking') report.state = 'unverified'
      else if (report.exit !== undefined && report.exit !== 0) report.state = 'failed'
      return {
        status: started ? 'partial' : 'failed',
        partial: started ? error : undefined,
        error,
        ...result(),
      }
    }
  }
  return { view, guard, run }
}
