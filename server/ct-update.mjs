import { isDeepStrictEqual } from 'node:util'
import { step } from './activity.mjs'
import { execute } from './ssh-session.mjs'
import { requireValue as check, SshError } from './ssh-keys.mjs'

// Never accept a command, package name or option from a model or the browser.
// The index and dpkg database stay untouched during review.
function command(client, id, args, timeout = 30000) {
  check(Number.isSafeInteger(id) && id >= 100 && id <= 999999999)
  return execute(
    client,
    '/usr/sbin/pct exec ' + id + ' -- env LC_ALL=C DEBIAN_FRONTEND=noninteractive ' + args,
    'packages',
    { timeout, limit: 4194304 },
  )
}

async function simulate(client, id) {
  const output = (await command(client, id, 'apt-get --simulate --no-remove upgrade')).toString()
  const items = []
  for (const line of output.split('\n')) {
    check(
      !/^(Remv|Purg) /.test(line) && !/^[1-9]\d* not fully installed or removed/.test(line),
      'unsupported',
    )
    if (!line.startsWith('Inst ')) continue
    const match =
      /^Inst ([a-z0-9][a-z0-9+.:_-]{0,127}) \[([a-zA-Z0-9.+:~_-]{1,128})\] \(([a-zA-Z0-9.+:~_-]{1,128})[ )]/.exec(
        line,
      )
    check(match && items.length < 512, 'unsupported')
    items.push({ field: match[1], before: match[2], after: match[3] })
  }
  const count =
    /^(\d+) upgraded, 0 newly installed, 0 to remove/m.exec(output) ??
    /^\s*Upgrading: (\d+), Installing: 0, Removing: 0/m.exec(output)
  check(count && Number(count[1]) === items.length, 'unsupported')
  return items.sort((a, b) => a.field.localeCompare(b.field))
}

export async function inspectUpdate(client, id) {
  const release = await command(client, id, 'head -c 8192 /etc/os-release')
  const os = /^ID=["']?(debian|ubuntu)["']?$/m.exec(release.toString())?.[1]
  check(os, 'unsupported')
  check(!(await command(client, id, 'dpkg --audit')).toString().trim(), 'packages')
  const packages = await simulate(client, id)
  return { os, packages }
}

// A clean audit and an empty upgrade list do not prove the exact versions
// installed. Use a fixed query and compare its output locally.
async function verifyVersions(client, id, packages) {
  const rows = await command(
    client,
    id,
    "dpkg-query -W -f='${Package}\\t${Architecture}\\t${Version}\\t${db:Status-Status}\\n'",
  )
  const installed = new Set()
  for (const line of rows.toString().split('\n')) {
    const [name, arch, version, status] = line.split('\t')
    if (status !== 'installed') continue
    installed.add(name + '=' + version)
    installed.add(name + ':' + arch + '=' + version)
  }
  check(
    packages.every((p) => installed.has(p.field + '=' + p.after)),
    'unverified',
  )
}

export async function updateCt(client, id, expected, authorize) {
  authorize()
  step('apt_index')
  await command(client, id, 'apt-get -q -o APT::Update::Error-Mode=any update', 180000)
  const actual = await inspectUpdate(client, id)
  check(isDeepStrictEqual(actual, expected), 'packages_changed')
  if (actual.packages.length) {
    authorize()
    step('apt_upgrade')
    try {
      await command(
        client,
        id,
        'apt-get -q -y --no-remove -o Dpkg::Options::=--force-confold upgrade',
        900000,
      )
    } catch {
      // Some packages may already have been unpacked or configured.
      throw new SshError('unverified')
    }
  }
  step('verify')
  if (actual.packages.length) await verifyVersions(client, id, actual.packages)
  const after = await inspectUpdate(client, id)
  check(after.os === expected.os && after.packages.length === 0, 'unverified')
  return { updated: actual.packages.length }
}
