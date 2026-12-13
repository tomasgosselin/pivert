// Optional Linux integration test. Everything including the TCP listener is in
// two disposable, unprivileged network namespaces with no external interfaces.
import { spawnSync } from 'node:child_process'
import { guardScript } from '../server/service-guest.mjs'
import { resolveAccess } from '../server/service-access.mjs'
import assert from 'node:assert/strict'
const generated = guardScript({
  key: '01234567-abcd-1234-1234-123456789012',
  plan: { app: { port: 8080 } },
  ip: '192.0.2.1',
  routes: resolveAccess([{ source: '192.0.2.2' }, { source: '192.0.2.8/30' }], '192.0.2.1/24', []),
})
const rules = generated.split("<<'PIVERT_NFT'\n")[1]?.split('\nPIVERT_NFT\n')[0]
assert.ok(rules?.startsWith('add table inet pivert_'))
const script =
  [
    'set -euo pipefail',
    'test "$(ip -o link show | wc -l)" = 1',
    'unshare --net sleep 60 &',
    'client=$!',
    'sleep 0.1',
    'test "$(readlink /proc/self/ns/net)" != "$(readlink /proc/$client/ns/net)"',
    'sender(){ nsenter -t "$client" --net "$@"; }',
    'ip link add eth0 type veth peer name link0',
    'ip link set link0 netns "$client"',
    'ip link set lo up',
    'ip link set eth0 up',
    'ip addr add 192.0.2.1/24 dev eth0',
    'sender ip link set link0 up',
    'for id in 2 3 9; do sender ip addr add 192.0.2.$id/24 dev link0; done',
    'nc -lk 192.0.2.1 8080 </dev/null >/dev/null &',
    'sleep 0.2',
    'connect(){ sender nc -s "192.0.2.$1" -z -w 2 192.0.2.1 8080; }',
    'connect 3',
    'echo "Control connection OK"',
    'for pass in 1 2; do',
    "nft -c -f - <<'PIVERT_NFT'",
    rules,
    'PIVERT_NFT',
    "nft -f - <<'PIVERT_NFT'",
    rules,
    'PIVERT_NFT',
    'connect 2',
    'connect 9',
    'if connect 3; then echo "Unlisted client reached the service" >&2; exit 1; fi',
    'echo "Pass $pass: single authorized IPv4 and allowed subnet reached port, unauthorized client denied"',
    'done',
    "bash -n <<'PIVERT_END'",
    generated,
    'PIVERT_END',
  ].join('\n') + '\n'
const wsl = process.platform === 'win32' && process.argv[2] === '--wsl'
const launch = wsl ? ['wsl.exe', '-d', process.argv[3] ?? 'Debian', '--exec', 'unshare'] : ['unshare']
const result = spawnSync(
  launch[0],
  [
    ...launch.slice(1),
    '--user',
    '--map-root-user',
    '--net',
    '--pid',
    '--fork',
    '--mount-proc',
    '/bin/bash',
    '-s',
  ],
  { input: script, stdio: ['pipe', 'inherit', 'inherit'], timeout: 30000 },
)
assert.equal(result.status, 0, result.error?.message)
