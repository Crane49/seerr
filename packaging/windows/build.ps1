<#
.SYNOPSIS
  Builds the Seerr Windows installer (Seerr-Setup-<version>.exe).

.DESCRIPTION
  1. Builds Seerr from this checkout (pnpm install + pnpm build).
  2. Stages a self-contained copy: the built app, production-only
     node_modules, a private Node.js runtime and the WinSW service wrapper.
  3. Compiles the desktop app (packaging\windows\desktop) with the C# compiler
     that is part of Windows.
  4. Compiles packaging\windows\seerr.iss with Inno Setup 6.

  Requirements on the build machine: Node.js with the same major version as
  $NodeVersion (native modules are compiled for it), pnpm 10, git, and
  Inno Setup 6 (unless -SkipInstaller).

.EXAMPLE
  pwsh packaging\windows\build.ps1
  pwsh packaging\windows\build.ps1 -Version 3.5.2-win.1 -UpdateRepo Crane49/seerr
#>
[CmdletBinding()]
param(
  # Release version, e.g. 3.5.2-win.1. Leave empty for a development build.
  [string]$Version,
  # GitHub "owner/repo" the installed app checks for updates.
  [string]$UpdateRepo = $(if ($env:GITHUB_REPOSITORY) { $env:GITHUB_REPOSITORY } else { 'seerr-team/seerr' }),
  [string]$NodeVersion = '24.24.0',
  [string]$NodeSha256 = '97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc',
  [string]$WinSWVersion = 'v2.15.0',
  [string]$WinSWSha256 = '224bc2a25e9a7897cd465fa77e1e042d8fe317e48ab45c6f8ae1f15452f8f99a',
  [string]$WebView2Version = '1.0.4443.33',
  [string]$WebView2Sha256 = 'a570cb0767db31c525040c4f889aa32cedbd71ff92d5fc2e0e98b85f9530d44b',
  [switch]$SkipAppBuild,
  [switch]$SkipInstaller
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$PackagingDir = $PSScriptRoot
$Root = (Resolve-Path (Join-Path $PackagingDir '..\..')).Path
$Out = Join-Path $PackagingDir 'out'
$Stage = Join-Path $Out 'stage'
$StageApp = Join-Path $Stage 'app'
$Downloads = Join-Path $Out 'downloads'

function Invoke-Checked {
  param([string]$File, [string[]]$Arguments)
  Write-Host "> $File $($Arguments -join ' ')" -ForegroundColor Cyan
  & $File @Arguments
  if ($LASTEXITCODE -ne 0) { throw "$File exited with code $LASTEXITCODE" }
}

function Get-VerifiedDownload {
  param([string]$Url, [string]$Path, [string]$Sha256)
  if (-not (Test-Path $Path)) {
    Write-Host "Downloading $Url"
    Invoke-WebRequest -Uri $Url -OutFile $Path -UseBasicParsing
  }
  $actual = (Get-FileHash -Algorithm SHA256 $Path).Hash.ToLowerInvariant()
  if ($actual -ne $Sha256.ToLowerInvariant()) {
    Remove-Item $Path -Force
    throw "Checksum mismatch for $Url (expected $Sha256, got $actual)"
  }
}

# --- Checks ------------------------------------------------------------------
$buildNodeMajor = ((& node -v) -replace '^v', '').Split('.')[0]
$bundledNodeMajor = $NodeVersion.Split('.')[0]
if ($buildNodeMajor -ne $bundledNodeMajor) {
  throw "Build machine runs Node $buildNodeMajor but the installer bundles Node $bundledNodeMajor. Native modules must match; install Node $bundledNodeMajor."
}

Push-Location $Root
try {
  $commit = (& git rev-parse HEAD).Trim()
  # Without -Version this is a development build: the app reports
  # "develop-<commit>" and the installer is labelled dev-<short commit>.
  $Version = $Version.Trim().TrimStart('v')
  $IsRelease = [bool]$Version
  if ($IsRelease -and $Version -notmatch '^\d+\.\d+\.\d+([-+][0-9A-Za-z.-]+)?$') {
    throw "Version '$Version' is not a semantic version such as 3.5.2 or 3.5.2-win.1"
  }
  if (-not $IsRelease) { $Version = "dev-$($commit.Substring(0, 7))" }
  Write-Host "Building Seerr $Version ($commit) for Windows" -ForegroundColor Green

  # --- 1. Build the app ------------------------------------------------------
  $env:CI = 'true'
  $env:CYPRESS_INSTALL_BINARY = '0'
  $env:COMMIT_TAG = $commit
  if (-not $SkipAppBuild) {
    Invoke-Checked pnpm @('install', '--frozen-lockfile')
    Invoke-Checked pnpm @('build')
  }

  # --- 2. Stage --------------------------------------------------------------
  if (Test-Path $Stage) { Remove-Item $Stage -Recurse -Force }
  New-Item -ItemType Directory -Force -Path $StageApp, $Downloads | Out-Null

  foreach ($item in @('dist', 'public', '.next')) {
    Copy-Item -Recurse -Force (Join-Path $Root $item) (Join-Path $StageApp $item)
  }
  $nextCache = Join-Path $StageApp '.next\cache'
  if (Test-Path $nextCache) { Remove-Item $nextCache -Recurse -Force }

  foreach ($file in @('package.json', 'pnpm-lock.yaml', '.npmrc', 'next.config.mjs', 'seerr-api.yml', 'LICENSE')) {
    Copy-Item -Force (Join-Path $Root $file) (Join-Path $StageApp $file)
  }
  New-Item -ItemType Directory -Force -Path (Join-Path $StageApp 'bin') | Out-Null
  Copy-Item -Force (Join-Path $Root 'bin\prepare.mjs') (Join-Path $StageApp 'bin\prepare.mjs')

  # Release builds report their own version instead of develop-<commit>.
  if ($IsRelease) {
    $pkgPath = Join-Path $StageApp 'package.json'
    $pkg = [IO.File]::ReadAllText($pkgPath)
    $pkg = [regex]::Replace($pkg, '"version":\s*"[^"]*"', "`"version`": `"$Version`"", 1)
    [IO.File]::WriteAllText($pkgPath, $pkg)
  }

  # Same marker the Docker image writes, so the app reports its build commit.
  Set-Content -Encoding ascii -Path (Join-Path $StageApp 'committag.json') -Value "{`"commitTag`": `"$commit`"}"
}
finally {
  Pop-Location
}

# Production dependencies only. A hoisted (flat) layout avoids pnpm's
# symlinks/junctions, which installers cannot copy reliably.
Push-Location $StageApp
try {
  Invoke-Checked pnpm @('install', '--prod', '--frozen-lockfile', '--config.node-linker=hoisted')
}
finally {
  Pop-Location
}
Get-ChildItem -Path $StageApp -Recurse -Filter '*.map' -File | Remove-Item -Force

# --- Node.js runtime -----------------------------------------------------------
$nodeZipName = "node-v$NodeVersion-win-x64"
$nodeZip = Join-Path $Downloads "$nodeZipName.zip"
Get-VerifiedDownload "https://nodejs.org/dist/v$NodeVersion/$nodeZipName.zip" $nodeZip $NodeSha256
$nodeExtract = Join-Path $Downloads $nodeZipName
if (-not (Test-Path $nodeExtract)) { Expand-Archive -Path $nodeZip -DestinationPath $Downloads -Force }
$stageNode = Join-Path $Stage 'node'
New-Item -ItemType Directory -Force -Path $stageNode | Out-Null
Copy-Item -Force (Join-Path $nodeExtract 'node.exe') $stageNode
Copy-Item -Force (Join-Path $nodeExtract 'LICENSE') (Join-Path $stageNode 'LICENSE')

# --- WinSW service wrapper -----------------------------------------------------
$winsw = Join-Path $Downloads "WinSW-x64-$WinSWVersion.exe"
Get-VerifiedDownload "https://github.com/winsw/winsw/releases/download/$WinSWVersion/WinSW-x64.exe" $winsw $WinSWSha256
Copy-Item -Force $winsw (Join-Path $Stage 'seerr-service.exe')
$serviceXml = [IO.File]::ReadAllText((Join-Path $PackagingDir 'seerr-service.xml'))
$serviceXml = $serviceXml.Replace('@UPDATE_REPO@', $UpdateRepo)
[IO.File]::WriteAllText((Join-Path $Stage 'seerr-service.xml'), $serviceXml)

# --- Desktop app ---------------------------------------------------------------
$webView2Zip = Join-Path $Downloads "webview2-$WebView2Version.zip"
Get-VerifiedDownload "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$WebView2Version/microsoft.web.webview2.$WebView2Version.nupkg" $webView2Zip $WebView2Sha256
$webView2 = Join-Path $Downloads "webview2-$WebView2Version"
if (-not (Test-Path $webView2)) { Expand-Archive -Path $webView2Zip -DestinationPath $webView2 -Force }
$desktopSource = Join-Path $PackagingDir 'desktop'
$stageDesktop = Join-Path $Stage 'desktop'
New-Item -ItemType Directory -Force -Path $stageDesktop | Out-Null
$webView2Dlls = @('Microsoft.Web.WebView2.Core.dll', 'Microsoft.Web.WebView2.WinForms.dll') |
  ForEach-Object { Join-Path $webView2 "lib\net462\$_" }
Copy-Item -Force $webView2Dlls $stageDesktop
Copy-Item -Force (Join-Path $webView2 'runtimes\win-x64\native\WebView2Loader.dll') $stageDesktop
Copy-Item -Force (Join-Path $webView2 'LICENSE.txt') (Join-Path $stageDesktop 'WebView2-LICENSE.txt')
Copy-Item -Force (Join-Path $desktopSource 'Seerr.exe.config') $stageDesktop
$icon = Join-Path $PackagingDir 'seerr.ico'
Invoke-Checked "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" (@(
    '/nologo', '/target:winexe', '/platform:x64', '/optimize+', '/warnaserror+',
    "/out:$(Join-Path $stageDesktop 'Seerr.exe')",
    "/win32icon:$icon",
    "/win32manifest:$(Join-Path $desktopSource 'app.manifest')",
    "/resource:$icon,seerr.ico",
    '/reference:System.Net.Http.dll', '/reference:System.Xml.Linq.dll'
  ) + ($webView2Dlls | ForEach-Object { "/reference:$_" }) + (Join-Path $desktopSource 'Seerr.cs'))

$stageSize = (Get-ChildItem $Stage -Recurse -File | Measure-Object Length -Sum).Sum / 1MB
Write-Host ("Staged {0:N0} MB in {1}" -f $stageSize, $Stage) -ForegroundColor Green

# --- 4. Installer --------------------------------------------------------------
if ($SkipInstaller) { return }

$iscc = (Get-Command iscc.exe -ErrorAction SilentlyContinue).Source
if (-not $iscc) {
  foreach ($candidate in @("${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe", "$env:ProgramFiles\Inno Setup 6\ISCC.exe", "$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe")) {
    if (Test-Path $candidate) { $iscc = $candidate; break }
  }
}
if (-not $iscc) { throw 'Inno Setup 6 (ISCC.exe) not found. Install it with: winget install JRSoftware.InnoSetup' }

Invoke-Checked $iscc @("/DAppVersion=$Version", "/DStageDir=$Stage", "/O$Out", (Join-Path $PackagingDir 'seerr.iss'))
Write-Host "Installer: $(Join-Path $Out "Seerr-Setup-$Version.exe")" -ForegroundColor Green
