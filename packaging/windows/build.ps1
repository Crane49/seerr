<#
.SYNOPSIS
  Builds the Seerr Windows installer (Seerr-Setup-<version>.exe).

.DESCRIPTION
  1. Builds Seerr from this checkout (pnpm install + pnpm build).
  2. Stages a self-contained copy: the built app, production-only
     node_modules, a private Node.js runtime and the WinSW service wrapper.
  3. Compiles packaging\windows\seerr.iss with Inno Setup 6.

  Requirements on the build machine: Node.js with the same major version as
  $NodeVersion (native modules are compiled for it), pnpm 10, git, and
  Inno Setup 6 (unless -SkipInstaller).

.EXAMPLE
  pwsh packaging\windows\build.ps1
  pwsh packaging\windows\build.ps1 -Version 3.5.2 -SkipInstaller
#>
[CmdletBinding()]
param(
  [string]$Version,
  [string]$NodeVersion = '24.24.0',
  [string]$NodeSha256 = '97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc',
  [string]$WinSWVersion = 'v2.15.0',
  [string]$WinSWSha256 = '224bc2a25e9a7897cd465fa77e1e042d8fe317e48ab45c6f8ae1f15452f8f99a',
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
  if (-not $Version) {
    # Needs release tags; forks often lack them, so fetch them from upstream.
    & git fetch --quiet --tags https://github.com/seerr-team/seerr 2>$null
    $Version = (& git describe --tags --match 'v[0-9]*' 2>$null)
    if ($Version) {
      $Version = $Version.Trim().TrimStart('v')
    } else {
      $Version = "dev-$($commit.Substring(0, 7))"
    }
  }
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
Copy-Item -Force (Join-Path $PackagingDir 'seerr-service.xml') (Join-Path $Stage 'seerr-service.xml')

$stageSize = (Get-ChildItem $Stage -Recurse -File | Measure-Object Length -Sum).Sum / 1MB
Write-Host ("Staged {0:N0} MB in {1}" -f $stageSize, $Stage) -ForegroundColor Green

# --- 3. Installer --------------------------------------------------------------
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
