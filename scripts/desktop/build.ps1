$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path
$compiler = Join-Path $env:SystemRoot 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$cache = Join-Path $root '.deps\webview2'
$output = Join-Path $root 'desktop'
$env:TMP = $env:TEMP = Join-Path $root '.work'
Write-Host "WebView2 SDK: $cache  ->  $output"
New-Item -ItemType Directory -Force -Path $env:TMP,$cache,$output | Out-Null
$pkg = Join-Path $cache 'sdk.zip'
if (!(Test-Path -LiteralPath $pkg)) {
    $version = '1.0.4370.26'
    $uri = "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$version/microsoft.web.webview2.$version.nupkg"
    Invoke-WebRequest -UseBasicParsing -Uri $uri -OutFile $pkg
}
if ((Get-FileHash -Algorithm SHA256 -LiteralPath $pkg).Hash -ne '1C0DACAC84B70109B3FD42F90C53A0BA942ABC3A87590D7A4E0CCD86E4A06CF4') {
    throw 'Unexpected Microsoft.Web.WebView2 SDK hash'
}
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [IO.Compression.ZipFile]::OpenRead($pkg)
try {
    foreach ($entry in 'lib/net462/Microsoft.Web.WebView2.Core.dll','lib/net462/Microsoft.Web.WebView2.WinForms.dll','runtimes/win-x64/native/WebView2Loader.dll','LICENSE.txt','NOTICE.txt') {
        $target = Join-Path $output ([IO.Path]::GetFileName($entry))
        [IO.Compression.ZipFileExtensions]::ExtractToFile($zip.GetEntry($entry),$target,$true)
    }
} finally { $zip.Dispose() }
& $compiler /nologo /target:winexe /platform:x64 /codepage:65001 /optimize+ /r:System.Windows.Forms.dll /r:System.Drawing.dll "/r:$output\Microsoft.Web.WebView2.Core.dll" "/r:$output\Microsoft.Web.WebView2.WinForms.dll" "/out:$output\PatrolWindowV2.exe" "$PSScriptRoot\PatrolWindow.cs"
if ($LASTEXITCODE) {throw 'PatrolWindow build failed'}
