# Invoked from portable.ps1 after the production runtime and site have been staged.
param([string]$Stage, [string]$Archive, [string]$Output)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$root = Split-Path -Parent $PSScriptRoot
$work = Split-Path -Parent $Stage
$compiler = Join-Path $env:SystemRoot 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$package = '1.0.4370.26'
$web = Join-Path $root ".reports/webview2.$package.nupkg"
if (-not (Test-Path -LiteralPath $web -PathType Leaf)) {
    Invoke-WebRequest -Uri "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$package/microsoft.web.webview2.$package.nupkg" -OutFile $web
}
if ((Get-FileHash -LiteralPath $web -Algorithm SHA256).Hash -ne '1C0DACAC84B70109B3FD42F90C53A0BA942ABC3A87590D7A4E0CCD86E4A06CF4') {
    throw 'Unexpected WebView2 package checksum.'
}
$zip = [System.IO.Compression.ZipFile]::OpenRead($web)
try {
    foreach ($path in @('lib/net462/Microsoft.Web.WebView2.Core.dll','lib/net462/Microsoft.Web.WebView2.WinForms.dll','runtimes/win-x64/native/WebView2Loader.dll','LICENSE.txt','NOTICE.txt')) {
        $leaf = Split-Path -Leaf $path
        if ($path.EndsWith('.txt')) { $leaf = "WEBVIEW2-$leaf" }
        [System.IO.Compression.ZipFileExtensions]::ExtractToFile($zip.GetEntry($path), (Join-Path $Stage $leaf))
    }
} finally { $zip.Dispose() }

# Reuse the repository's official avatar as a PNG-backed Windows icon.
Add-Type -AssemblyName System.Drawing
$icon = Join-Path $work 'PiVErt.ico'
$source = [System.Drawing.Image]::FromFile((Join-Path $root 'docs/brand/avatar.png'))
$bitmap = [System.Drawing.Bitmap]::new($source, 256, 256)
$png = [System.IO.MemoryStream]::new()
$writer = [System.IO.BinaryWriter]::new([System.IO.File]::Create($icon))
try {
    $bitmap.Save($png, [System.Drawing.Imaging.ImageFormat]::Png)
    $writer.Write([byte[]]@(0,0,1,0,1,0,0,0,0,0,1,0,32,0))
    $writer.Write([int]$png.Length)
    $writer.Write([int]22)
    $writer.Write($png.ToArray())
} finally {
    $source.Dispose()
    $bitmap.Dispose()
    $png.Dispose()
    $writer.Dispose()
}
$version = (Get-Content -LiteralPath (Join-Path $root 'package.json') -Raw | ConvertFrom-Json).version
if ($version -notmatch '^\d+\.\d+\.\d+(-[a-z0-9.]+)?$') { throw 'Invalid release version.' }
$info = Join-Path $work 'Info.cs'
Set-Content -LiteralPath $info -Encoding utf8 -Value @(
    'using System.Reflection;',
    '[assembly: AssemblyTitle("PiVErt")]',
    '[assembly: AssemblyProduct("PiVErt Desktop")]',
    ('[assembly: AssemblyVersion("' + ($version -split '-')[0] + '.0")]'),
    ('[assembly: AssemblyInformationalVersion("' + $version + '")]')
)
$common = @('/nologo','/target:winexe','/platform:x64','/optimize+','/codepage:65001','/r:System.Windows.Forms.dll',"/win32icon:$icon")
& $compiler @common '/r:System.Drawing.dll' "/r:$Stage\Microsoft.Web.WebView2.Core.dll" "/r:$Stage\Microsoft.Web.WebView2.WinForms.dll" "/out:$Stage\PiVErt.exe" $info (Join-Path $root 'desktop/Window.cs') (Join-Path $root 'desktop/Update.cs')
if ($LASTEXITCODE -ne 0) { throw 'Window build failed.' }
[System.IO.Compression.ZipFile]::CreateFromDirectory($Stage, $Archive, [System.IO.Compression.CompressionLevel]::Optimal, $true)
& $compiler @common '/r:System.IO.Compression.dll' '/r:System.IO.Compression.FileSystem.dll' "/resource:$Archive,windows.zip" "/out:$Output" $info (Join-Path $root 'desktop/Launcher.cs')
if ($LASTEXITCODE -ne 0) { throw 'Launcher build failed.' }
