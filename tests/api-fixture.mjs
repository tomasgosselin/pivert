import { randomBytes } from 'node:crypto'
import { call, completed, sse, finalText, planResult } from './pili-fixture.mjs'

// Generate a different server extension and parameter on every run. Only
// the SSH fixture knows them. The simulated model must read discovery first.
export function apiFixture() {
  const extension = 'policies-' + randomBytes(4).toString('hex')
  const weight = 'weight-' + randomBytes(4).toString('hex')
  const base = '/nodes/pve-lab'
  const collection = base + '/' + extension
  const upid = 'UPID:pve-lab:00001ABC:0012ABCD:677230A1:policy:17:root@pam:'
  const records = new Map([
    ['early', 2],
    ['obsolete', 8],
  ])
  const writes = []
  const usage = (verb, path, spec = '', description = '') =>
    'USAGE: pvesh ' + verb + ' ' + path + ' ' + spec + '\n\n  ' + description + '\n\n'
  const options =
    '  --' +
    weight +
    '  <integer> (0 - 20)\n\n      Scheduling weight.\n\n  --password <string>\n\n  --digest <string>\n\n'
  const lab = {
    extension,
    weight,
    records,
    writes,
    reads: [],
    collection,
    taskReads: 0,
    configure(f) {
      const previous = f.state.service
      f.state.service = (cmd, input) => {
        const found = /^\/usr\/bin\/pvesh (usage|ls|get|set|create|delete) '([^']+)'(.*)$/.exec(cmd)
        if (!found) return previous?.(cmd, input)
        const [, verb, path, flags] = found
        if (path === base) {
          if (verb === 'usage') return [usage('get', path, '', 'Node index.')]
          if (verb === 'ls')
            return [JSON.stringify(lab.children ?? [{ name: extension, capabilities: 'Dr-c-' }])]
        }
        if (path === base + '/tasks/' + upid + '/status' && verb === 'get') {
          lab.taskReads++
          return [
            JSON.stringify(
              lab.taskReads === 1
                ? { status: 'running', upid }
                : {
                    status: 'stopped',
                    upid,
                    exitstatus: lab.failTask ? 'ERROR' : (lab.exitStatus ?? 'OK'),
                  },
            ),
          ]
        }
        if (path !== collection && !path.startsWith(collection + '/')) return previous?.(cmd, input)
        const key = path.split('/').at(-1)
        const value = records.get(key)
        const digest = String(value ?? 0).padStart(40, '0')
        if (verb === 'usage') {
          if (path === collection)
            return [
              usage('get', path, '', 'List policies.') +
                usage('create', path, '--name <string> [OPTIONS]', 'Add policy.') +
                '  --name   <string>\n\n      Name of the policy.\n\n' +
                options,
            ]
          if (key === 'commit') return [usage('create', path, '', 'Apply changes asynchronously.')]
          return [
            usage('get', path, '', 'Get policy.') +
              usage('set', path, '[OPTIONS]', 'Update policy.') +
              (lab.schemaChanged ? '' : options) +
              usage('delete', path, '', 'Delete policy.'),
          ]
        }
        const row = ([id, n]) => ({
          id,
          [weight]: n,
          password: 'do-not-forward',
          description: 'do-not-forward',
          secret: 'do-not-forward',
        })
        if (verb === 'get') {
          lab.reads.push(path)
          if (path !== collection && !records.has(key)) return ['', 1]
          return path === collection
            ? [JSON.stringify([...records].map(row))]
            : [JSON.stringify({ ...row([key, value]), digest })]
        }
        writes.push(cmd)
        if (lab.failAt === writes.length) return ['', 1]
        const args = Object.fromEntries(
          [...flags.matchAll(/'--([\w-]+)=([^']*)'/g)].map((m) => [m[1], m[2]]),
        )
        // The real CLI runs a worker in the foreground. Its whole log reaches
        // stdout before the result, and its last line can lack a newline. A
        // failed worker still exits with code zero.
        if (verb === 'create' && key === 'commit')
          return [
            (lab.log ?? 'activating policies\nprogress 50%\nprogress 100%\n') +
              (lab.noTask ? '' : JSON.stringify(upid) + '\n'),
          ]
        if (verb === 'create' && path === collection && args.name)
          records.set(args.name, Number(args[weight]))
        else if (verb === 'set' && args.digest === digest && !lab.ignore)
          records.set(key, Number(args[weight]))
        else if (verb === 'delete') records.delete(key)
        else if (!lab.ignore) return ['', 1]
        return ['null']
      }
    },
    respond(body, customize = (steps) => steps) {
      const result = planResult(body)
      if (result) {
        return finalText(
          result.status === 'verified' ? 'Plan natif vérifié.' : 'Résultat ' + result.status,
        )
      }
      const outputs = body.input
        .filter((i) => i.type === 'function_call_output')
        .map((i) => JSON.parse(i.output))
      const send = (name, args) => sse([completed([call(name, args)])])
      if (!outputs.length) return send('discover_proxmox_api', { path: '@node', children: true })
      const path = '@node/' + outputs[0].children[0]
      if (outputs.length === 1) return send('discover_proxmox_api', { path, children: false })
      if (outputs.length === 2) return send('read_proxmox_api', { path, parameters: [], offset: 0 })
      const field = Object.keys(outputs[1].methods.POST.options).find((k) => k !== 'name')
      const [{ id }] = outputs[2].rows
      const params = (name, value) => [{ name, value }]
      const verify = (id, test) => ({
        path,
        parameters: [],
        where: params('id', id),
        field: '',
        test,
        expected: null,
      })
      const steps = [
        {
          method: 'PUT',
          path: path + '/' + id,
          parameters: params(field, '5'),
          effect: 'Passer la priorité de la règle existante à 5.',
          verify: {
            path: path + '/' + id,
            parameters: [],
            where: [],
            field,
            test: 'equals',
            expected: '5',
          },
        },
        {
          method: 'POST',
          path,
          parameters: [...params('name', 'late'), ...params(field, '4')],
          effect: 'Créer la règle late.',
          verify: verify('late', 'present'),
        },
        {
          method: 'DELETE',
          path: path + '/obsolete',
          parameters: [],
          effect: 'Supprimer la règle obsolete.',
          verify: verify('obsolete', 'absent'),
        },
        {
          method: 'POST',
          path: path + '/commit',
          parameters: [],
          effect: 'Activer les nouvelles priorités.',
          verify: null,
        },
      ]
      return send('prepare_proxmox_api', { steps: customize(steps, outputs) })
    },
  }
  return lab
}
