export function capabilities(offline: boolean, team = false, localAI = false) {
  const personal = !offline && !team
  return { offline, team, ssh: personal, chatGPT: personal && !localAI }
}

export const offline =
  typeof document === 'undefined' ||
  location.protocol === 'file:' ||
  document.querySelector('meta[name="pivert-offline"]') !== null ||
  !!import.meta.env?.DEV
