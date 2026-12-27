<#
.SYNOPSIS
  Installs the built installer and checks the Seerr desktop app.

.DESCRIPTION
  Meant for a throwaway machine (the GitHub Actions runner): it installs Seerr
  for real, including its service, and leaves it installed. Run build.ps1 first.
#>
[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$Out = Join-Path $PSScriptRoot 'out'
$Shots = Join-Path $Out 'screenshots'
New-Item -ItemType Directory -Force -Path $Shots | Out-Null
$InstallDir = Join-Path $env:ProgramFiles 'Seerr'
$Exe = Join-Path $InstallDir 'desktop\Seerr.exe'
$DebugPort = 9333

Add-Type -AssemblyName System.Drawing, System.Windows.Forms
Add-Type @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class Win {
  delegate bool EnumProc(IntPtr h, IntPtr p);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr p);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  // Visible top-level windows with a title.
  public static List<IntPtr> Visible(int pid) {
    var found = new List<IntPtr>();
    EnumWindows((h, p) => {
      uint owner; GetWindowThreadProcessId(h, out owner);
      if (owner == pid && IsWindowVisible(h) && Title(h) != "") found.Add(h);
      return true;
    }, IntPtr.Zero);
    return found;
  }
  public static string Title(IntPtr h) { var s = new StringBuilder(300); GetWindowText(h, s, 300); return s.ToString(); }
}
'@

function Wait-Until {
  param([string]$What, [scriptblock]$Condition, [int]$Seconds = 30)
  $deadline = (Get-Date).AddSeconds($Seconds)
  while ((Get-Date) -lt $deadline) {
    $result = & $Condition
    if ($result) { Write-Host "ok   $What" -ForegroundColor Green; return $result }
    Start-Sleep -Milliseconds 500
  }
  Save-Screenshot 'failure'
  Write-Host "::error::Desktop app test failed: $What"
  throw "Failed: $What"
}

function Save-Screenshot {
  param([string]$Name)
  $bounds = [Windows.Forms.SystemInformation]::VirtualScreen
  $bitmap = [Drawing.Bitmap]::new($bounds.Width, $bounds.Height)
  $graphics = [Drawing.Graphics]::FromImage($bitmap)
  $graphics.CopyFromScreen($bounds.Location, [Drawing.Point]::Empty, $bounds.Size)
  $bitmap.Save((Join-Path $Shots "$Name.png"))
  $graphics.Dispose(); $bitmap.Dispose()
}

function Install-Seerr {
  $setup = Get-ChildItem $Out -Filter 'Seerr-Setup-*.exe' | Sort-Object LastWriteTime | Select-Object -Last 1
  $process = Start-Process $setup.FullName -ArgumentList '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', "/LOG=$(Join-Path $Out 'install.log')" -Wait -PassThru
  if ($process.ExitCode -ne 0) { throw "Installer exited with code $($process.ExitCode)" }
}

function Get-App { Get-Process Seerr -ErrorAction SilentlyContinue | Where-Object Path -EQ $Exe }
function Get-AppWindows { $app = Get-App; if ($app) { [Win]::Visible($app.Id) } }

# The pages the app has open, through the browser's debugging port.
function Get-Pages {
  try { Invoke-RestMethod "http://127.0.0.1:$DebugPort/json" -TimeoutSec 3 | ForEach-Object { $_ } | Where-Object type -EQ 'page' } catch { }
}

function Invoke-Page {
  param([string]$Script)
  $page = Get-Pages | Where-Object url -Like 'http://localhost:5055/*' | Select-Object -First 1
  $socket = [Net.WebSockets.ClientWebSocket]::new()
  $none = [Threading.CancellationToken]::None
  $socket.ConnectAsync($page.webSocketDebuggerUrl, $none).Wait()
  $message = @{ id = 1; method = 'Runtime.evaluate'; params = @{ expression = $Script; userGesture = $true } } | ConvertTo-Json -Compress
  $socket.SendAsync([Text.Encoding]::UTF8.GetBytes($message), 'Text', $true, $none).Wait()
  $buffer = [byte[]]::new(65536)
  $null = $socket.ReceiveAsync([ArraySegment[byte]]::new($buffer), $none).Result
  $socket.Dispose()
}

$WM_CLOSE = 0x10
$WM_SYSCOMMAND = 0x112
$SC_MINIMIZE = [IntPtr]0xF020

# --- Install -------------------------------------------------------------------
Install-Seerr
$null = Wait-Until 'desktop shortcut points at the app' {
  $link = Join-Path ([Environment]::GetFolderPath('CommonDesktopDirectory')) 'Seerr.lnk'
  (Test-Path $link) -and (New-Object -ComObject WScript.Shell).CreateShortcut($link).TargetPath -eq $Exe
}

# --- Open ----------------------------------------------------------------------
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--remote-debugging-port=$DebugPort"
Start-Process $Exe
$null = Wait-Until 'window opens' { Get-AppWindows }
Save-Screenshot '1-starting'
$null = Wait-Until 'Seerr page loads in the window' { Get-Pages | Where-Object url -Like 'http://localhost:5055/*' } 120
Start-Sleep 5
Save-Screenshot '2-open'
$app = Get-App
$window = @(Get-AppWindows)[0]

# --- Window buttons and tray -----------------------------------------------------
$null = [Win]::PostMessage($window, $WM_SYSCOMMAND, $SC_MINIMIZE, [IntPtr]::Zero)
$null = Wait-Until 'minimize hides the window' { -not (Get-AppWindows | Where-Object { $_ -eq $window }) }
Start-Sleep 2
Save-Screenshot '3-in-tray'
Start-Process $Exe
$null = Wait-Until 'opening it again brings the same window back' { Get-AppWindows | Where-Object { $_ -eq $window } }
$null = [Win]::PostMessage($window, $WM_CLOSE, [IntPtr]::Zero, [IntPtr]::Zero)
$null = Wait-Until 'close hides the window' { -not (Get-AppWindows | Where-Object { $_ -eq $window }) }
$null = Wait-Until 'the app keeps running, once' { @(Get-App).Count -eq 1 -and (Get-App).Id -eq $app.Id }
Start-Process $Exe
$null = Wait-Until 'window is back' { Get-AppWindows | Where-Object { $_ -eq $window } }

# --- Links and pop-ups -----------------------------------------------------------
Invoke-Page "window.testPopup = window.open('/login/plex/loading', 'Plex Auth', 'width=600,height=700')"
$null = Wait-Until 'sign-in pop-up opens in the app' { (Get-Pages | Where-Object url -Like '*/login/plex/loading') -and @(Get-AppWindows).Count -eq 2 }
Start-Sleep 2
Save-Screenshot '4-popup'
Invoke-Page 'window.testPopup.close()'
$null = Wait-Until 'the page can close its pop-up' { @(Get-AppWindows).Count -eq 1 }
Invoke-Page "window.open('https://example.com/', '_blank')"
Start-Sleep 5
$null = Wait-Until 'other sites do not open inside the app' { @(Get-AppWindows).Count -eq 1 -and -not (Get-Pages | Where-Object url -Like '*example.com*') }
Invoke-Page "location.href = 'https://example.com/'"
Start-Sleep 5
$null = Wait-Until 'the app stays on Seerr' { Get-Pages | Where-Object url -Like 'http://localhost:5055/*' }

# --- Service stops and returns -----------------------------------------------------
Stop-Service Seerr
Invoke-Page 'location.reload()'
Start-Sleep 35
Save-Screenshot '5-service-stopped'
Start-Service Seerr
$null = Wait-Until 'the page comes back after the service restarts' { Get-Pages | Where-Object { $_.url -like 'http://localhost:5055/*' -and $_.title -like '*Seerr*' } } 120

# --- Upgrade while running, start in tray -------------------------------------------
Install-Seerr
$null = Wait-Until 'upgrading closes the running app' { -not (Get-App) }
Start-Process $Exe -ArgumentList '--tray'
$null = Wait-Until 'starts again' { Get-App }
Start-Sleep 3
$null = Wait-Until '--tray starts without a window' { -not (Get-AppWindows) }
Stop-Process -Id (Get-App).Id
Write-Host 'All desktop app checks passed.' -ForegroundColor Green
