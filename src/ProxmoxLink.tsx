import { ExternalLink } from 'lucide-react'
import type { Guest } from './exploration.ts'
import type { Host } from './useHost.tsx'
import { l } from './locale.ts'

export function address(text: string) {
  try {
    if (!/^https:\/\/[a-z\d.:\[\]-]+\/?$/i.test(text.trim())) return
    const url = new URL(text.trim())
    if (url.protocol === 'https:' && url.host && url.port !== '0') return url.origin
  } catch {
    /* Invalid addresses are never opened. */
  }
}

export function proxmoxOrigin(host?: string, project?: string) {
  try {
    for (const key of [project, host]) {
      const known = key && localStorage.getItem('pivert.console.' + key)
      if (known && address(known)) return address(known)!
    }
  } catch {
    /* The address is an optional preference. */
  }
  return host ? 'https://' + host + ':8006' : ''
}

export function adminURL(origin: string, node: string, guest?: Guest) {
  if (!address(origin) || !/^[a-z0-9][a-z0-9._-]{0,99}$/i.test(node)) return
  const type = guest ? (guest.kind === 'CT' ? 'lxc' : 'qemu') : 'node'
  const id = guest?.id ?? node
  const desktop = !!(window as Window & { chrome?: { webview?: unknown } }).chrome?.webview
  return (
    address(origin) +
    (desktop ? '/#pivert-admin-' + type + '-' + id : '/#v1:0:=' + type + '%2F' + id + ':4:::::::')
  )
}
export function ProxmoxLink({ host, node, guest }: { host: Host; node: string; guest?: Guest }) {
  if (!host.profile?.access) return null
  const origin = proxmoxOrigin(host.profile.host, host.project)
  const url = adminURL(origin, node, guest)
  return url ? (
    <a
      className="secondary pve-link"
      target="_blank"
      rel="noopener noreferrer"
      href={url}
      title={l('Administration Proxmox VE', 'Proxmox VE administration') + ' · ' + origin}
    >
      Proxmox VE <ExternalLink size={14} />
    </a>
  ) : null
}
