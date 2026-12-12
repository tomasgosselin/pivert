# Package the standalone launcher for the current Windows user.
# No WiX installation, registry writes or installation of PiVErt on the build PC.
param(
    [Parameter(Mandatory)][string]$Launcher,
    [Parameter(Mandatory)][string]$Icon,
    [Parameter(Mandatory)][string]$Output
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$root = Split-Path -Parent $PSScriptRoot
$work = Join-Path $root ('.reports/installer-' + [guid]::NewGuid().ToString('N'))
$null = New-Item -ItemType Directory -Path $work
$package = Join-Path $root '.reports/wix.3.14.1.nupkg'
if (-not (Test-Path -LiteralPath $package -PathType Leaf)) {
    Invoke-WebRequest -Uri 'https://api.nuget.org/v3-flatcontainer/wix/3.14.1/wix.3.14.1.nupkg' -OutFile $package
}
if ((Get-FileHash -LiteralPath $package -Algorithm SHA256).Hash -ne '15D50463C73DCE31FBEA5440AC33AF47E92D54D4188166D207E9E39577B8FE0F') {
    throw 'Unexpected WiX package checksum.'
}
[System.IO.Compression.ZipFile]::ExtractToDirectory($package, $work)
$tools = Join-Path $work 'tools'
$version = (Get-Item -LiteralPath $Launcher).VersionInfo.ProductVersion
if ($version -notmatch '^(\d+\.\d+\.\d+)(?:-[a-z0-9.]+)?$') { throw 'Invalid release version.' }
$msiVersion = $Matches[1]
$license = Join-Path $work 'License.rtf'
$content = [IO.File]::ReadAllText((Join-Path $root 'LICENSE')).Replace('\','\\').Replace('{','\{').Replace('}','\}')
$rtf = '{\rtf1\ansi\deff0{\fonttbl{\f0 Segoe UI;}}\f0\fs18 ' + ($content -replace '\r?\n', '\par ') + '}'
[IO.File]::WriteAllText($license, $rtf, [Text.Encoding]::ASCII)
$obj = Join-Path $work 'Installer.wixobj'
& (Join-Path $tools 'candle.exe') -nologo -arch x64 "-dVersion=$msiVersion" "-dLauncher=$Launcher" "-dAppIcon=$Icon" "-dLicense=$license" -out $obj (Join-Path $root 'desktop/Installer.wxs')
if ($LASTEXITCODE -ne 0) { throw 'MSI compilation failed.' }
$msi = Join-Path $work 'PiVErt.msi'
& (Join-Path $tools 'light.exe') -nologo -ext (Join-Path $tools 'WixUIExtension.dll') -cultures:fr-fr -out $msi $obj
if ($LASTEXITCODE -ne 0) { throw 'MSI link failed.' }
# Inspect the shortcut, installation scope and payload without installing the MSI.
# The standard WiX dialogs do not need to be reconstructed for these checks.
$inspect = Join-Path $work 'inspect'
$xml = Join-Path $work 'inspect.wxs'
& (Join-Path $tools 'dark.exe') -nologo -sui -x $inspect -out $xml $msi
if ($LASTEXITCODE -ne 0) { throw 'MSI verification failed.' }
[xml]$database = Get-Content -LiteralPath $xml -Encoding utf8 -Raw
$shortcut = $database.SelectSingleNode("//*[local-name()='Shortcut' and @Id='StartMenu' and @Directory='ProgramMenuFolder' and @Target='[#Launcher]']")
$payload = Join-Path $inspect 'File/Launcher'
if (-not $shortcut -or $database.SelectSingleNode("//*[local-name()='Property' and @Id='ALLUSERS']") -or
    (Get-FileHash -LiteralPath $payload).Hash -ne (Get-FileHash -LiteralPath $Launcher).Hash) {
    throw 'Unexpected MSI contents.'
}
Copy-Item -LiteralPath $msi -Destination $Output -Force
