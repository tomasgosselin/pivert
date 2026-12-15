import { createHash } from 'node:crypto'

// Simulated installed API. No real host, private profile or provider.
export function configFixture() {
  const data = {
    'lxc/121/config': {
      hostname: 'services-web',
      cores: 2,
      memory: 2048,
      cpuunits: 80,
      net0: 'name=eth0,hwaddr=AA:BB:CC:DD:EE:FF,ip=dhcp,firewall=1,rate=4',
      net3: 'name=eth3,bridge=vmbr5,ip=172.31.0.4/24,hwaddr=AA:BB:CC:CC:EE:FF',
    },
    'lxc/122/config': {
      hostname: 'archive',
      memory: 1024,
      net4: 'name=eth4,bridge=old,hwaddr=AA:BB:CC:DD:EE:02,ip=dhcp',
    },
    'qemu/150/config': {
      name: 'vm-lab',
      memory: 4096,
      cores: 2,
      net2: 'virtio=AA:BB:CC:DD:EE:03,bridge=vmbr8,firewall=1',
      net5: 'virtio=AA:BB:CC:DD:EE:04,bridge=vmbr5,rate=3',
    },
    'firewall/options': { enable: 0, log_level_in: 'info' },
    config: { wakeonlan: 'private-setting', startall_onboot_delay: 2 },
    time: { timezone: 'Europe/Brussels' },
    dns: { search: 'internal.example', dns1: '192.0.2.13', dns2: '192.0.2.14' },
  }
  const digest = (value) => createHash('sha1').update(JSON.stringify(value)).digest('hex')
  const lab = {
    data,
    writes: [],
    configure(f) {
      f.state.service = (cmd) => {
        if (cmd.includes("/network'"))
          return [
            JSON.stringify([5, 6, 8, 9].map((n) => ({ iface: 'vmbr' + n, type: 'bridge', active: 1 }))),
          ]
        const found = /^\/usr\/bin\/pvesh (get|set|usage) '\/nodes\/pve-lab\/([^']+)'/.exec(cmd)
        if (!found) return
        const [, verb, path] = found
        const cfg = data[path]
        if (!cfg) return ['', 1]
        const nodeSetting = path === 'time' || path === 'dns'
        if (verb === 'usage' && nodeSetting)
          return [
            path === 'time'
              ? '  --timezone <string>\n'
              : '  --search   <string>\n  --dns1     <string>\n  --dns2     <string>\n  --dns3     <string>\n',
          ]
        if (verb === 'usage')
          return [
            [
              '  --digest   <string>',
              '  --delete   <string>',
              '  --net[n]   [model=]<model>',
              '  --memory   <integer> (16 - 9999)',
              '  --cores    <integer>',
              '  --cpuunits <integer>',
              '  --startall_onboot_delay <integer>',
              '  --onboot   <boolean>',
              '  --enable <boolean>',
              '  --log_level_in <enum>',
              '  --name <string>',
              '  --hostname <string>',
              '  --password <string>',
              '  --hookscript <string>',
              '  --skiplock <boolean>',
              '  --vmid <integer>',
              '  --args <string>',
              '  --sshkeys <string>',
            ].join('\n'),
          ]
        if (verb === 'get') {
          if (nodeSetting)
            return [
              JSON.stringify(
                path === 'time' ? { ...cfg, time: Date.now(), localtime: Date.now() } : cfg,
              ),
            ]
          const pending =
            cmd.includes('--current 1') && lab.pending === path ? (lab.original ?? cfg) : cfg
          return [
            JSON.stringify({
              ...pending,
              digest: digest(cfg),
              cipassword: 'private-setting',
              hookscript: 'private-setting',
            }),
          ]
        }
        lab.writes.push(cmd)
        if ((!nodeSetting && !cmd.includes('--digest ' + digest(cfg))) || lab.fail === path)
          return ['', 1]
        if (path === 'dns') {
          if (!cmd.includes('--search ') || cmd.includes('--delete')) return ['', 1]
          for (const k of Object.keys(cfg)) delete cfg[k]
        }
        lab.original ??= structuredClone(cfg)
        for (const [, key, value] of cmd.matchAll(/--([\w-]+) '([^']+)'/g)) {
          if (key === 'delete') for (const field of value.split(',')) delete cfg[field]
          else cfg[key] = /^\d+$/.test(value) ? Number(value) : value
        }
        if (lab.changed === path) cfg.net0 = 'name=eth0,bridge=vmbr8,rate=9'
        return ['']
      }
    },
  }
  return lab
}
