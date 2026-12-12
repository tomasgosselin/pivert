import { tr } from './messages.ts'
export type Engine = 'CT' | 'Docker' | 'Compose'
export type Category = 'Web' | 'Données' | 'Outils' | 'Multimédia' | 'Supervision'
export type Recipe = {
  id: string
  name: string
  category: Category
  description: string
  image: string
  engine: Engine
  port: number
  cpu: number
  ram: number
  disk: number
  volume: string
}

// Resources are example starting values, not upstream requirements.
// A Docker or Compose recipe uses its own VM in this model.
const recipes: Recipe[] = [
  {
    id: 'nginx',
    name: 'Nginx',
    category: 'Web',
    get description() {
      return tr('Serveur HTTP pour tes sites statiques.')
    },
    image: 'nginx:stable-alpine',
    engine: 'CT',
    port: 80,
    cpu: 1,
    ram: 512,
    disk: 4,
    volume: '/usr/share/nginx/html',
  },
  {
    id: 'wordpress',
    name: 'WordPress',
    category: 'Web',
    get description() {
      return tr('Site et base MariaDB sur un réseau privé.')
    },
    image: 'wordpress:apache',
    engine: 'Compose',
    port: 80,
    cpu: 2,
    ram: 2048,
    disk: 24,
    volume: '/var/www/html',
  },
  {
    id: 'nextcloud',
    name: 'Nextcloud',
    category: 'Outils',
    get description() {
      return tr('Stockage, partage de fichiers et collaboration.')
    },
    image: 'nextcloud:apache',
    engine: 'Compose',
    port: 80,
    cpu: 2,
    ram: 4096,
    disk: 64,
    volume: '/var/www/html',
  },
  {
    id: 'grafana',
    name: 'Grafana',
    category: 'Supervision',
    get description() {
      return tr('Tableaux de bord et suivi des métriques.')
    },
    image: 'grafana/grafana',
    engine: 'Docker',
    port: 3000,
    cpu: 2,
    ram: 2048,
    disk: 16,
    volume: '/var/lib/grafana',
  },
  {
    id: 'postgres',
    name: 'PostgreSQL',
    category: 'Données',
    get description() {
      return tr('Base de données relationnelle.')
    },
    image: 'postgres:17',
    engine: 'Docker',
    port: 5432,
    cpu: 2,
    ram: 4096,
    disk: 32,
    volume: '/var/lib/postgresql/data',
  },
  {
    id: 'caddy',
    name: 'Caddy',
    category: 'Web',
    get description() {
      return tr('Reverse proxy et serveur web.')
    },
    image: 'caddy:2',
    engine: 'CT',
    port: 80,
    cpu: 1,
    ram: 512,
    disk: 4,
    volume: '/data',
  },
  {
    id: 'redis',
    name: 'Redis',
    category: 'Données',
    get description() {
      return tr('Cache et magasin de données en mémoire.')
    },
    image: 'redis:7-alpine',
    engine: 'Docker',
    port: 6379,
    cpu: 1,
    ram: 1024,
    disk: 8,
    volume: '/data',
  },
  {
    id: 'uptime',
    name: 'Uptime Kuma',
    category: 'Supervision',
    get description() {
      return tr('Surveillance de disponibilité des services.')
    },
    image: 'louislam/uptime-kuma:1',
    engine: 'Docker',
    port: 3001,
    cpu: 1,
    ram: 1024,
    disk: 8,
    volume: '/app/data',
  },
  {
    id: 'gitea',
    name: 'Gitea',
    category: 'Outils',
    get description() {
      return tr('Dépôts Git, tickets et revues de code.')
    },
    image: 'gitea/gitea',
    engine: 'Docker',
    port: 3000,
    cpu: 2,
    ram: 2048,
    disk: 16,
    volume: '/data',
  },
  {
    id: 'jellyfin',
    name: 'Jellyfin',
    category: 'Multimédia',
    get description() {
      return tr('Bibliothèque de films et de musique.')
    },
    image: 'jellyfin/jellyfin',
    engine: 'Docker',
    port: 8096,
    cpu: 4,
    ram: 4096,
    disk: 64,
    volume: '/config',
  },
  {
    id: 'prometheus',
    name: 'Prometheus',
    category: 'Supervision',
    get description() {
      return tr('Collecte et conservation des métriques.')
    },
    image: 'prom/prometheus',
    engine: 'Docker',
    port: 9090,
    cpu: 2,
    ram: 2048,
    disk: 32,
    volume: '/prometheus',
  },
  {
    id: 'vault',
    name: 'Vaultwarden',
    category: 'Outils',
    get description() {
      return tr('Coffre de mots de passe auto-hébergé.')
    },
    image: 'vaultwarden/server',
    engine: 'Docker',
    port: 80,
    cpu: 1,
    ram: 1024,
    disk: 8,
    volume: '/data',
  },
]
export const custom: Recipe = {
  id: 'custom',
  get name() {
    return tr('Image personnalisée')
  },
  category: 'Outils',
  get description() {
    return tr('Référence d’image OCI ou Docker.')
  },
  image: '',
  engine: 'Docker',
  port: 8080,
  cpu: 1,
  ram: 1024,
  disk: 8,
  volume: '',
}
export const catalog = [...recipes, custom]
export const recipe = (id: string) => catalog.find((r) => r.id === id) ?? custom

// Community manifests are data, never executable plug-ins.
export function addRecipes(text: string) {
  if (text.length > 100000) throw new Error()
  const doc = JSON.parse(text)
  if (
    doc?.format !== 'pivert-catalog-v1' ||
    !Array.isArray(doc.apps) ||
    !doc.apps.length ||
    doc.apps.length > 50
  )
    throw new Error()
  const ids = new Set(catalog.map((r) => r.id))
  const list = doc.apps.map((app: Recipe): Recipe => {
    const id = 'community-' + app.id
    if (!/^[a-z][a-z0-9-]{1,39}$/.test(app.id) || ids.has(id)) throw new Error()
    ids.add(id)
    if (
      typeof app.name !== 'string' ||
      !app.name.trim() ||
      app.name.length > 60 ||
      typeof app.description !== 'string' ||
      app.description.length > 210 ||
      typeof app.image !== 'string' ||
      !/^[a-zA-Z0-9][a-zA-Z0-9._:/@-]{1,180}$/.test(app.image)
    )
      throw new Error()
    if (!['CT', 'Docker', 'Compose'].includes(app.engine)) throw new Error()
    for (const [n, min, max] of [
      [app.cpu, 1, 32],
      [app.disk, 1, 2048],
      [app.port, 1, 65535],
      [app.ram, 128, 131072],
    ])
      if (!Number.isInteger(n) || n < min || n > max) throw new Error()
    return {
      id,
      name: app.name,
      description: app.description,
      image: app.image,
      engine: app.engine,
      cpu: app.cpu,
      ram: app.ram,
      disk: app.disk,
      port: app.port,
      category: 'Outils',
      volume: '',
    }
  })
  catalog.splice(catalog.length - 1, 0, ...list)
  return list.length
}
