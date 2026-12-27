<#
.SYNOPSIS
  Builds the Seerr desktop app and checks its window and tray behavior.

.DESCRIPTION
  Runs the app against a small stand-in for the Seerr server, so it needs
  neither the installer nor a Seerr build. Close Seerr's own window first.
#>
[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$Out = Join-Path $PSScriptRoot 'out'
$Shots = Join-Path $Out 'screenshots'
New-Item -ItemType Directory -Force -Path $Shots | Out-Null
$TestDir = Join-Path $Out 'desktop-test'
$Exe = Join-Path $TestDir 'desktop\Seerr.exe'
$Port = 5099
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
  Write-Host "Windows: $(Get-AppWindows | ForEach-Object { [Win]::Title($_) })"
  Write-Host "Pages: $(Get-Pages | ForEach-Object url)"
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

function Start-Server {
  $script:Server = Start-Process node -ArgumentList "`"$TestDir\server.js`"", $Port -PassThru -WindowStyle Hidden
}

function Get-App { Get-Process Seerr -ErrorAction SilentlyContinue | Where-Object Path -EQ $Exe }
function Get-AppWindows { $app = Get-App; if ($app) { [Win]::Visible($app.Id) } }

# The pages the app has open, through the browser's debugging port.
function Get-Pages {
  try { Invoke-RestMethod "http://127.0.0.1:$DebugPort/json" -TimeoutSec 3 | ForEach-Object { $_ } | Where-Object type -EQ 'page' } catch { }
}

function Invoke-Page {
  param([string]$Script)
  $page = Get-Pages | Where-Object url -Like "http://localhost:$Port/*" | Select-Object -First 1
  $socket = [Net.WebSockets.ClientWebSocket]::new()
  $none = [Threading.CancellationTokenSource]::new(10000).Token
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

# --- Build and start the stand-in server ----------------------------------------
& (Join-Path $PSScriptRoot 'desktop\build-desktop.ps1') -OutDir (Split-Path $Exe) -Downloads (Join-Path $Out 'downloads')
# The app reads its port from the service definition, like in a real install.
Set-Content (Join-Path $TestDir 'seerr-service.xml') "<service><env name=`"PORT`" value=`"$Port`" /></service>"
Set-Content (Join-Path $TestDir 'server.js') @'
require('http').createServer((req, res) => {
  res.setHeader('Content-Type', 'text/html');
  res.end('<title>Test - Seerr</title><body style="background:#111827;color:#fff;font:24px sans-serif">Stand-in page ' + req.url.replace(/[<&]/g, ''));
}).listen(Number(process.argv[2]));
'@
Start-Server

# --- Open ----------------------------------------------------------------------
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--remote-debugging-port=$DebugPort"
Start-Process $Exe
$null = Wait-Until 'window opens' { Get-AppWindows }
Save-Screenshot '1-starting'
$null = Wait-Until 'Seerr page loads in the window' { Get-Pages | Where-Object url -Like "http://localhost:$Port/*" }
Start-Sleep 1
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
Start-Sleep 2
$null = Wait-Until 'other sites do not open inside the app' { @(Get-AppWindows).Count -eq 1 -and -not (Get-Pages | Where-Object url -Like '*example.com*') }
Invoke-Page "location.href = 'https://example.com/'"
Start-Sleep 2
$null = Wait-Until 'the app stays on Seerr' { Get-Pages | Where-Object url -Like "http://localhost:$Port/*" }

# --- Server stops and returns ------------------------------------------------------
Stop-Process -Id $Server.Id
Invoke-Page 'setTimeout(() => location.reload(), 100)'
Start-Sleep 35
Save-Screenshot '5-server-stopped'
Start-Server
$null = Wait-Until 'the page comes back with the server' { Get-Pages | Where-Object { $_.url -like "http://localhost:$Port/*" -and $_.title -eq 'Test - Seerr' } }

# --- Start in the tray ---------------------------------------------------------------
Stop-Process -Id (Get-App).Id
$null = Wait-Until 'stopped' { -not (Get-App) }
Start-Process $Exe -ArgumentList '--tray'
$null = Wait-Until 'starts again' { Get-App }
Start-Sleep 3
$null = Wait-Until '--tray starts without a window' { -not (Get-AppWindows) }

Stop-Process -Id (Get-App).Id, $Server.Id
Write-Host 'All desktop app checks passed.' -ForegroundColor Green
