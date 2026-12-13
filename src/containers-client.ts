import { l } from './locale.ts'
import { privateRequest, sshMessage } from './ssh-client.ts'

export type Target = { access: string; id: number }
export type ComposeProject = { name: string; dir: string; files: string[]; key: string; count: number }
export type Docker = {
  compose: string
  projects: ComposeProject[]
  containers: {
    id: string
    name: string
    image: string
    state: string
    status: string
    project: string
    service: string
    ports: string
  }[]
  images: { id: string; repo: string; tag: string; size: string; created: string; pullable: boolean }[]
}
export type Document = { content: string; version: string }
export type FileRef = { project: string; file: number }
export type Operation =
  | { action: 'start' | 'shutdown' | 'reboot' }
  | { action: 'container-start' | 'container-stop' | 'container-restart'; container: string }
  | { action: 'pull'; image: string }
  | { action: 'compose-up' | 'compose-pull' | 'compose-stop' | 'compose-restart'; project: string }
type Request =
  | { action: 'status' | 'docker' }
  | { action: 'logs'; container: string }
  | ({ action: 'edit' } & FileRef)
  | ({ action: 'save' | 'validate'; confirmed: boolean } & FileRef & Document)
  | (Operation & { confirmed: true })

export function ct<T>(target: Target, request: Request) {
  return privateRequest<T>('ssh/ct', { ...target, ...request })
}

export function ctError(e: unknown) {
  const code = (e as Error).message
  const messages: Record<string, string> = {
    power: l(
      'Commande refusée ou interrompue. Actualise l’état du CT avant de réessayer.',
      'Command refused or interrupted. Refresh CT status before retrying.',
    ),
    unverified: l(
      'Proxmox n’a pas confirmé le nouvel état. Actualise le CT avant de réessayer.',
      'Proxmox did not confirm the new state. Refresh the CT before retrying.',
    ),
    docker: l(
      'Docker inaccessible dans ce CT. Vérifie que le client est installé et que le moteur tourne.',
      'Docker unavailable in this CT. Check that the CLI is installed and the engine is running.',
    ),
    container: l(
      'Action Docker impossible. Actualise la liste des conteneurs.',
      'Docker action failed. Refresh the container list.',
    ),
    logs: l('Journaux indisponibles pour ce conteneur.', 'Logs unavailable for this container.'),
    image: l(
      'Indique une référence d’image valide, par exemple nginx:alpine.',
      'Enter a valid image reference such as nginx:alpine.',
    ),
    pull: l(
      'Échec du pull. Vérifie le nom, le tag et l’accès au registre depuis le CT.',
      'Pull failed. Check the image name, tag and registry access from the CT.',
    ),
    compose: l(
      'Compose a signalé un échec. Vérifie le projet dans la console du CT.',
      'Compose reported a failure. Check the project in the CT console.',
    ),
    composeInvalid: l(
      'Compose n’a pas validé la configuration. Vérifie le YAML, les variables et les fichiers associés.',
      'Compose validation failed. Check the YAML, variables and related files.',
    ),
    file: l(
      'Fichier indisponible. Vérifie les chemins, les permissions et les liens symboliques dans le CT.',
      'File unavailable. Check paths, permissions and symbolic links in the CT.',
    ),
    project: l(
      'Projet modifié ou fichiers ambigus. Relance la détection Docker.',
      'Project changed or files are ambiguous. Detect Docker again.',
    ),
    fileSize: l(
      'Le fichier doit contenir du texte UTF-8 et ne pas dépasser 256 Kio.',
      'Use a nonempty UTF-8 file of up to 256 KiB.',
    ),
    conflict: l(
      'Le fichier distant a changé. Rien n’a été écrasé. Copie tes modifications avant de rouvrir le fichier.',
      'The remote file changed. Nothing was overwritten. Copy your edits before reopening the file.',
    ),
    save: l(
      'Écriture impossible. Vérifie le fichier et les droits dans le CT.',
      'Write failed. Check the file and permissions inside the CT.',
    ),
    changed: l(
      'La cible a changé. Actualise Docker ou relis l’inventaire par SSH.',
      'Target changed. Refresh Docker or read the inventory over SSH again.',
    ),
    limit: l('La réponse dépasse 2 Mio.', 'The response exceeds 2 MiB.'),
    timeout: l(
      'Délai dépassé. Vérifie l’état distant avant de relancer une action.',
      'Timed out. Check remote state before retrying the action.',
    ),
  }
  return messages[code] ?? sshMessage(code)
}
