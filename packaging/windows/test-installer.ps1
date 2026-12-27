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
  # Show where the time went, without the 160,000 copied files.
  Select-String -Path $log -CaseSensitive -Pattern 'Starting the installation', 'Installation process succeeded', 'Run entry', 'Process exit code' | ForEach-Object { Write-Host "  $($_.Line)" }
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
    $title = Get-App | ForEach-Object MainWindowTitle | Where-Object { $_ } | Select-Object -First 1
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

function Assert-InTray {
  Start-Sleep 5
  if (@(Get-App).Count -ne 1) { throw 'The tray icon is not running after setup' }
  if ((Get-App).MainWindowTitle) { throw 'A window opened by itself after setup' }
  Write-Host 'Running in the tray after setup'
}

Install-Seerr
$startup = (Get-ItemProperty 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Run').Seerr
if ($startup -ne "`"$Exe`" --tray") { throw "Wrong startup entry: $startup" }
Assert-InTray
$link = Join-Path ([Environment]::GetFolderPath('CommonDesktopDirectory')) 'Seerr.lnk'
if (-not (Test-Path $link)) { throw 'No desktop shortcut' }
$target = (New-Object -ComObject WScript.Shell).CreateShortcut($link).TargetPath
if ($target -ne $Exe) { throw "The desktop shortcut points at $target" }
# Windows must see one app of its own: same identity on both shortcuts, with a name and icon.
$shell = New-Object -ComObject Shell.Application
foreach ($folder in [Environment]::GetFolderPath('CommonDesktopDirectory'), (Join-Path ([Environment]::GetFolderPath('CommonPrograms')) 'Seerr')) {
  $id = $shell.NameSpace($folder).ParseName('Seerr.lnk').ExtendedProperty('System.AppUserModel.ID')
  if ($id -ne 'Seerr.Desktop') { throw "Wrong app identity on the shortcut in ${folder}: $id" }
}
$identity = Get-ItemProperty 'HKLM:\Software\Classes\AppUserModelId\Seerr.Desktop'
if ($identity.DisplayName -ne 'Seerr' -or -not (Test-Path $identity.IconUri)) { throw "Wrong app registration: $identity" }

Start-Process $link
Wait-ForPage

$before = (Get-App).Id
Install-Seerr
if ((Get-App).Id -contains $before) { throw 'The old desktop app was still running after the upgrade' }
Assert-InTray
Start-Process $link
Wait-ForPage
Stop-Process -Id (Get-App).Id
Write-Host 'All installer checks passed.' -ForegroundColor Green
