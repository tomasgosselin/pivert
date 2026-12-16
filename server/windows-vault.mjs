import { spawnSync } from 'node:child_process'
import { join } from 'node:path'

// Use the Windows inbox .NET host. Only binary pipes carry key material. The
// command, arguments, environment and diagnostics never include a vault value.
function transform(input, protect) {
  const command = `
    $ErrorActionPreference = 'Stop'
    Add-Type -AssemblyName System.Security
    $buffer = [IO.MemoryStream]::new()
    [Console]::OpenStandardInput().CopyTo($buffer)
    $entropy = [Text.Encoding]::UTF8.GetBytes('PiVErt vault v1')
    $bytes = [Security.Cryptography.ProtectedData]::${protect ? 'Protect' : 'Unprotect'}(
      $buffer.ToArray(), $entropy, [Security.Cryptography.DataProtectionScope]::CurrentUser)
    [Console]::OpenStandardOutput().Write($bytes, 0, $bytes.Length)
  `
  const result = spawnSync(
    join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', command],
    { input, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true, timeout: 8000, maxBuffer: 16384 },
  )
  const output = result.stdout
  if (result.status !== 0 || !output || (protect ? output.length <= 32 : output.length !== 32)) {
    output?.fill(0)
    throw Error('protection')
  }
  return output
}

export const windowsVault =
  process.platform === 'win32'
    ? { protect: (key) => transform(key, true), unprotect: (blob) => transform(blob, false) }
    : undefined
