<#
.SYNOPSIS
  Installs Seerr, opens the desktop app, then upgrades while it is running.

.DESCRIPTION
  Changes the machine it runs on, so use a throwaway one (the GitHub runner).
#>
[CmdletBinding()]
param([Parameter(Mandatory)][string]$Setup)

$ErrorActionPreference = 'Stop'
$InstallDir = Join-Path $env:ProgramFiles 'Seerr'
$Exe = Join-Path $InstallDir 'desktop\Seerr.exe'
# Virus scanning makes unpacking thousands of small files very slow here.
Add-MpPreference -ExclusionPath $InstallDir -ErrorAction SilentlyContinue

function Install-Seerr {
  $log = Join-Path ([IO.Path]::GetTempPath()) "seerr-setup-$(Get-Random).log"
  $clock = [Diagnostics.Stopwatch]::StartNew()
  $process = Start-Process $Setup -ArgumentList '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', "/LOG=`"$log`"" -PassThru
  $finished = $process.WaitForExit(840000)
  # Everything but the copied files, to show where the time went.
  Select-String -Path $log -Pattern 'Run entry|Filename:|Process exit code|Starting the installation|Installation process succeeded|Error|Exception' | ForEach-Object { Write-Host "  $($_.Line)" }
  Get-Content $log -Tail 3 | ForEach-Object { Write-Host "  $_" }
  if (-not $finished) { throw 'The installer did not finish in 14 minutes' }
  if ($process.ExitCode -ne 0) { throw "The installer exited with code $($process.ExitCode)" }
  Write-Host "Installed in $([int]$clock.Elapsed.TotalSeconds) seconds"
}

function Get-App { Get-Process Seerr -ErrorAction SilentlyContinue | Where-Object Path -EQ $Exe }

function Wait-ForPage {
  # The window is called "Seerr" until a page has loaded and set its own title.
  $clock = [Diagnostics.Stopwatch]::StartNew()
  while ($clock.Elapsed.TotalSeconds -lt 240) {
    $title = (Get-App).MainWindowTitle
    if ($title -and $title -ne 'Seerr') {
      Write-Host "Page loaded after $([int]$clock.Elapsed.TotalSeconds) seconds: $title"
      return
    }
    Start-Sleep 1
  }
  Get-Service Seerr | Format-List Status, StartType | Out-Host
  Get-ChildItem "$env:ProgramData\Seerr\logs" -Recurse -File | ForEach-Object { Write-Host "== $($_.Name)"; Get-Content $_.FullName -Tail 20 | Out-Host }
  throw "Seerr did not load in the desktop app (window title: '$title')"
}

Install-Seerr
$link = Join-Path ([Environment]::GetFolderPath('CommonDesktopDirectory')) 'Seerr.lnk'
if (-not (Test-Path $link)) { throw 'No desktop shortcut' }
$target = (New-Object -ComObject WScript.Shell).CreateShortcut($link).TargetPath
if ($target -ne $Exe) { throw "The desktop shortcut points at $target" }
Start-Process $link
Wait-ForPage

Install-Seerr
if (Get-App) { throw 'The desktop app was still running after the upgrade' }
Start-Process $link
Wait-ForPage
Stop-Process -Id (Get-App).Id
Write-Host 'All installer checks passed.' -ForegroundColor Green
