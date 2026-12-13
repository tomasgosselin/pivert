import { execute, quote } from './ssh-session.mjs'
import { publicIdentity, requireValue as check, SshError } from './ssh-keys.mjs'

// This runs *as the selected guest account*, never as root on behalf of another user.
// Only canonical public material goes over stdin. Avoid following symlinks, appending
// to hard links or turning an existing restricted authorization into a second grant.
export const appendKey = String.raw`set -eu
umask 077
export PATH=/usr/bin:/bin
test "$(id -un)" = "$account" || exit 51
home=$(awk -F: -v u="$account" '$1==u {print $6; exit}' /etc/passwd)
case "$home" in /*) test "$home" != / || exit 51 ;; *) exit 51 ;; esac
test -d "$home" && test ! -L "$home" && cd "$home" || exit 51
test ! -L .ssh || exit 52
if ! test -d .ssh; then mkdir .ssh || exit 52; fi
cd .ssh || exit 52
if test "$(uname -s)" = FreeBSD; then
  owner() { stat -f %u .; }
  links() { stat -f %l "$1"; }
else
  owner() { stat -c %u .; }
  links() { stat -c %h "$1"; }
fi
test "$(owner)" = "$(id -u)" || exit 52
mkdir .pivert-key-lock || exit 53
trap 'rmdir .pivert-key-lock' EXIT
file=authorized_keys
test ! -L "$file" || exit 52
if test -e "$file"; then
  test -f "$file" && test -r "$file" && test -w "$file" && test "$(links "$file")" = 1 || exit 52
fi
present() {
  awk -v k="$key" 'BEGIN {split(k,a," ")} /^[[:space:]]*#/ {next}
    {for(i=1;i<NF;i++) if($i==a[1] && $(i+1)==a[2]) found=1}
    END {if(found)print "yes"}' "$file"
}
if test -f "$file"; then
  found=$(present) || exit 52
  if test "$found" = yes; then printf 'already'; exit 0; fi
fi
chmod 700 .
if ! test -e "$file"; then (set -C; : > "$file") || exit 52; fi
chmod 600 "$file"
if test -s "$file" && test -n "$(tail -c 1 "$file")"; then printf '\n' >> "$file"; fi
printf '%s\n' "$key" >> "$file"
test "$(present)" = yes || exit 52
printf 'added'
`

const codes = { 51: 'account', 52: 'keyFile', 53: 'keyBusy' }
export function keyRequest({ account, publicKey }) {
  check(typeof account === 'string' && /^[a-z_][a-z0-9_-]{0,31}$/.test(account), 'account')
  return { ...publicIdentity(publicKey), account }
}

export async function addKey(client, guest, { account, publicKey, fingerprint }) {
  const vm = guest.kind === 'VM'
  const command = vm
    ? '/usr/sbin/qm guest exec ' + guest.id + ' --pass-stdin 1 --timeout 25 -- '
    : '/usr/sbin/pct exec ' + guest.id + ' -- '
  const shell =
    account === 'root'
      ? ['/bin/sh', '-s']
      : [
          '/bin/sh',
          '-c',
          'if [ "$(uname -s)" = FreeBSD ]; then exec su "$1" -c "exec /bin/sh -s"; fi; exec su -s /bin/sh -c "exec /bin/sh -s" "$1"',
          'pivert',
          account,
        ]
  const input = 'account=' + quote(account) + '\nkey=' + quote(publicKey) + '\n' + appendKey
  const raw = await execute(client, command + shell.map(quote).join(' '), vm ? 'qga' : 'keyFile', {
    input,
    codes,
    timeout: 35000,
  })
  let outcome = raw.toString()
  if (vm) {
    let result
    try {
      result = JSON.parse(outcome)
    } catch {
      throw new SshError('qga')
    }
    check(result?.exited === 1 || result?.exited === true, 'qga')
    check(result.exitcode === 0, codes[result.exitcode] ?? 'keyFile')
    outcome = result['out-data']
  }
  check(outcome === 'added' || outcome === 'already', 'keyFile')
  return { outcome, account, fingerprint }
}
