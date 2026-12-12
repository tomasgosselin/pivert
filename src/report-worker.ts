import { setLanguage, type Language } from './locale.ts'
import type { Project } from './projects.ts'
import { dossier } from './reports.ts'

export type ArchiveRequest = { projects: Project[]; title: string; logo: string; language: Language }

self.onmessage = ({ data }: MessageEvent<ArchiveRequest>) => {
  setLanguage(data.language)
  const zip = dossier(data.projects, data.title, data.logo)
  self.postMessage(zip, { transfer: [zip.buffer] })
}
