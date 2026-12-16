# Build a self-contained Windows x64 release from the production build.
# Nothing from the local configuration, key store or test fixtures is bundled.
param([ValidatePattern('^[a-zA-Z0-9._-]+\.zip$')][string]$ArchiveName = 'PiVErt-Windows-x64.zip')
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$root = Split-Path -Parent $PSScriptRoot
$cache = Join-Path $root '.reports'
$null = New-Item -ItemType Directory -Force -Path $cache
$version = '24.24.0'
$binary = "node-v$version-win-x64"
$sha = '97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc'
$zip = Join-Path $cache 'node-dist.zip'
if (-not (Test-Path -LiteralPath $zip -PathType Leaf)) {
    Invoke-WebRequest -Uri "https://nodejs.org/dist/v$version/$binary.zip" -OutFile $zip
}
if ((Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash -ne $sha) {
    throw 'Unexpected Node.js archive checksum. Check .reports/node-dist.zip against nodejs.org.'
}
$work = Join-Path $cache ('portable-' + [guid]::NewGuid().ToString('N'))
$stage = Join-Path $work 'PiVErt'
$null = New-Item -ItemType Directory -Path $stage
$runtime = [System.IO.Compression.ZipFile]::OpenRead($zip)
try {
    foreach ($file in @('node.exe','LICENSE')) {
        $dest = if ($file -eq 'LICENSE') {'NODE-LICENSE.txt'} else {$file}
        [System.IO.Compression.ZipFileExtensions]::ExtractToFile($runtime.GetEntry("$binary/$file"), (Join-Path $stage $dest))
    }
} finally {
    $runtime.Dispose()
}
if ((Get-AuthenticodeSignature -LiteralPath (Join-Path $stage 'node.exe')).Status -ne 'Valid') {
    throw 'Node.js has no valid Authenticode signature.'
}
$files = @(
    'Start.cmd','Inventory.cmd','README.md','README.en.md','LICENSE','host.example.json',
    'docs/brand/banner.png','docs/interconnexions.png',
    'dist/index.html','dist/pivert.svg','dist/PiVErt.html',
    'docs/pili.md','docs/inventaire.md','docs/english.md','docs/parc.md','docs/versions.md','docs/acceptation.md','CHANGELOG.md','ROADMAP.md',
    'docs/apercu.png','docs/assistant.png','docs/exploration.png','docs/storage.png',
    'src/compliance.ts','src/ipam.ts','src/infra.ts','src/reports.ts','src/timeline.ts',
    'docs/grafana.json',
    'docs/serveur.md','scripts/account.mjs',
    'docs/operations.md',
    'docs/integrations.md','docs/openapi.json',
    'server/updates.mjs','package.json','docs/distribution.md','deploy/pivert.service','SECURITY.md','CONTRIBUTING.md',
    'server/integrations.mjs','src/automation-files.ts','scripts/pivert.mjs','integrations.example.json','catalog.example.json',
    'server/advice.mjs','server/http-json.mjs','models.example.json',
    'server/operations.mjs','server/opnsense.mjs','server/opnsense-guest.mjs',
    'server/opnsense-api.mjs','server/opnsense-interface.mjs','server/opnsense-routes.txt',
    'server/access.mjs','server/identity.mjs','server/tokens.mjs',
    'server/monitor.mjs','notifications.example.json',
    'server/pve.mjs','connections.example.json',
    'server/projects.mjs','src/projects.ts',
    'server/ssh.mjs','server/ssh-vault.mjs','server/windows-vault.mjs','server/ssh-keys.mjs',
    'server/activity.mjs','server/plans.mjs','server/ssh-session.mjs','server/containers.mjs','server/terminal.mjs',
    'server/guests.mjs','server/guest-keys.mjs','server/provision.mjs','server/pili.mjs','server/pili-instructions.mjs','server/pili-plans.mjs','server/inspection.mjs',
    'server/firewall-read.mjs','server/move.mjs','server/move-address.mjs','server/move-filter.mjs','server/move-execute.mjs',
    'server/firewall-plan.mjs','server/firewall-execute.mjs',
    'server/networks.mjs','server/network-links.mjs','server/network-read.mjs',
    'server/topology.mjs','server/router-api.mjs','server/ct-update.mjs','server/proxmox-config.mjs','server/proxmox-api.mjs','server/ssh-steps.mjs','server/ssh-output.mjs',
    'server/service-access.mjs','server/service-deploy.mjs','server/service-guest.mjs',
    'server/app.mjs','server/assistant.mjs','server/assistant-store.mjs','server/conversations.mjs','server/index.mjs','server/inventory.mjs','server/openai.mjs','server/pili-context.mjs',
    'src/assistant-data.ts','src/catalog.ts','src/exploration.ts','src/host.ts','src/locale.ts','src/messages.ts','src/model.ts',
    'scripts/releve.mjs','scripts/releve.py',
    'node_modules/jose/package.json','node_modules/jose/LICENSE.md'
)
foreach ($file in $files) {
    $dest = Join-Path $stage $file
    $null = New-Item -ItemType Directory -Force -Path (Split-Path -Parent $dest)
    if ($file.EndsWith('.cmd')) {
        $script = [System.IO.File]::ReadAllText((Join-Path $root $file))
        [System.IO.File]::WriteAllText($dest, ($script -replace '\r?\n', [System.Environment]::NewLine), [System.Text.Encoding]::ASCII)
    } else {
        Copy-Item -LiteralPath (Join-Path $root $file) -Destination $dest
    }
}
Copy-Item -LiteralPath (Join-Path $root 'node_modules/jose/dist') -Destination (Join-Path $stage 'node_modules/jose/dist') -Recurse
foreach ($pkg in @('nodemailer','yaml','fflate')) {
    $target = Join-Path $stage "node_modules/$pkg"
    $null = New-Item -ItemType Directory -Force -Path $target
    foreach ($part in @('package.json','LICENSE','dist','lib','esm')) {
        $source = Join-Path $root "node_modules/$pkg/$part"
        if (Test-Path -LiteralPath $source) { Copy-Item -LiteralPath $source -Destination $target -Recurse }
    }
}
& (Join-Path $stage 'node.exe') (Join-Path $root 'scripts/portable-auth.mjs') $stage
if ($LASTEXITCODE -ne 0) { throw 'Identity provider modules unavailable' }
& (Join-Path $stage 'node.exe') (Join-Path $root 'scripts/ssh-runtime.mjs') $stage
if ($LASTEXITCODE -ne 0) { throw 'SSH runtime packaging failed.' }
& (Join-Path $stage 'node.exe') (Join-Path $root 'scripts/portable-assets.mjs') $stage
if ($LASTEXITCODE -ne 0) { throw 'Browser assets unavailable' }
$licenses = @('react/LICENSE','react-dom/LICENSE','lucide-react/LICENSE','@fontsource-variable/inter/LICENSE','simple-icons/LICENSE.md','@xterm/xterm/LICENSE','@xterm/addon-fit/LICENSE')
foreach ($name in $licenses) {
    $license = Get-Content -LiteralPath (Join-Path $root "node_modules/$name") -Raw
    Add-Content -LiteralPath (Join-Path $stage 'THIRD-PARTY.txt') -Value @($name, $license, '') -Encoding utf8
}
& (Join-Path $stage 'node.exe') (Join-Path $stage 'server/index.mjs') --check
if ($LASTEXITCODE -ne 0) { throw 'Local startup check failed.' }
$release = $ArchiveName
$archive = Join-Path $work $release
$exe = [System.IO.Path]::ChangeExtension($release, 'exe')
$output = Join-Path $work $exe
& (Join-Path $PSScriptRoot 'desktop.ps1') -Stage $stage -Archive $archive -Output $output
$msi = [System.IO.Path]::ChangeExtension($release, 'msi')
$installer = Join-Path $work $msi
& (Join-Path $PSScriptRoot 'installer.ps1') -Launcher $output -Icon (Join-Path $work 'PiVErt.ico') -Output $installer
Copy-Item -LiteralPath $installer -Destination (Join-Path $root "dist/$msi") -Force
Copy-Item -LiteralPath $output -Destination (Join-Path $root "dist/$exe") -Force
Copy-Item -LiteralPath $archive -Destination (Join-Path $root "dist/$release") -Force
Get-FileHash -LiteralPath $archive,$output,$installer -Algorithm SHA256 | Format-List
