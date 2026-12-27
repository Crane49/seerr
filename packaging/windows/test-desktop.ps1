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
  [DllImport("user32.dll")] static extern void keybd_event(byte key, byte scan, uint flags, UIntPtr extra);
  static void Key(byte key, bool down) { keybd_event(key, 0, down ? 0u : 2u, UIntPtr.Zero); }
  // Win+B moves to the tray, Enter opens the hidden icons.
  public static void OpenTray() {
    Key(0x5B, true); Key(0x42, true); Key(0x42, false); Key(0x5B, false);
    System.Threading.Thread.Sleep(1000);
    Key(0x0D, true); Key(0x0D, false);
    System.Threading.Thread.Sleep(1000);
  }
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
  Write-Host "Windows: $((Get-Titles) -join ' | ')"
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

function Get-Titles { Get-AppWindows | ForEach-Object { [Win]::Title($_) } }

# Runs JavaScript in the app's page: the stand-in page keeps asking for some.
function Invoke-Page {
  param([string]$Script)
  $null = Invoke-RestMethod "http://localhost:$Port/run" -Method Post -Body $Script -ContentType 'text/plain'
}

$WM_CLOSE = 0x10
$WM_SYSCOMMAND = 0x112
$SC_MINIMIZE = [IntPtr]0xF020

# --- Build and start the stand-in server ----------------------------------------
& (Join-Path $PSScriptRoot 'desktop\build-desktop.ps1') -OutDir (Split-Path $Exe) -Downloads (Join-Path $Out 'downloads')
# The app reads its port from the service definition, like in a real install.
Set-Content (Join-Path $TestDir 'seerr-service.xml') "<service><env name=`"PORT`" value=`"$Port`" /></service>"
Set-Content (Join-Path $TestDir 'server.js') @'
let script = '';
require('http').createServer((req, res) => {
  if (req.url === '/run') {
    if (req.method === 'POST') {
      script = '';
      req.on('data', (chunk) => (script += chunk)).on('end', () => res.end());
    } else {
      res.end(script);
      script = '';
    }
    return;
  }
  res.setHeader('Content-Type', 'text/html');
  res.end(`<title>Test ${req.url.replace(/[<&]/g, '')} - Seerr</title>
<body style="background:#111827;color:#fff;font:24px sans-serif">Stand-in page
<script>if (!opener) setInterval(async () => (0, eval)(await (await fetch('/run')).text()), 300)</script>`);
}).listen(Number(process.argv[2]));
'@
Start-Server

# --- Open ----------------------------------------------------------------------
Start-Process $Exe
$null = Wait-Until 'window opens' { Get-AppWindows }
Save-Screenshot '1-starting'
$null = Wait-Until 'Seerr page loads in the window' { (Get-Titles) -eq 'Test / - Seerr' }
Start-Sleep 1
Save-Screenshot '2-open'
$app = Get-App
$window = @(Get-AppWindows)[0]

# --- Window buttons and tray -----------------------------------------------------
$null = [Win]::PostMessage($window, $WM_SYSCOMMAND, $SC_MINIMIZE, [IntPtr]::Zero)
$null = Wait-Until 'minimize hides the window' { -not (Get-AppWindows | Where-Object { $_ -eq $window }) }
Start-Sleep 2
[Win]::OpenTray()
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
$null = Wait-Until 'sign-in pop-up opens in the app' { (Get-Titles) -eq 'Test /login/plex/loading - Seerr' -and @(Get-AppWindows).Count -eq 2 }
Start-Sleep 2
Save-Screenshot '4-popup'
Invoke-Page 'window.testPopup.close()'
$null = Wait-Until 'the page can close its pop-up' { @(Get-AppWindows).Count -eq 1 }
Invoke-Page "window.open('https://example.com/', '_blank')"
Start-Sleep 2
$null = Wait-Until 'other sites do not open inside the app' { (@(Get-Titles) -join '|') -eq 'Test / - Seerr' }
$null = Wait-Until 'they open in the browser' { Get-Process | Where-Object MainWindowTitle -Like '*Example Domain*' }
Invoke-Page "location.href = 'https://example.com/'"
Start-Sleep 2
$null = Wait-Until 'the app stays on Seerr' { (@(Get-Titles) -join '|') -eq 'Test / - Seerr' }

# --- Server stops and returns ------------------------------------------------------
Invoke-Page "setTimeout(() => location.href = '/requests', 2000)"
Start-Sleep 1
Stop-Process -Id $Server.Id
Start-Sleep 40
Save-Screenshot '5-server-stopped'
Start-Server
$null = Wait-Until 'the page comes back with the server' { (Get-Titles) -eq 'Test / - Seerr' }

# --- Start in the tray ---------------------------------------------------------------
Stop-Process -Id (Get-App).Id
$null = Wait-Until 'stopped' { -not (Get-App) }
Start-Process $Exe -ArgumentList '--tray'
$null = Wait-Until 'starts again' { Get-App }
Start-Sleep 3
$null = Wait-Until '--tray starts without a window' { -not (Get-AppWindows) }

Stop-Process -Id (Get-App).Id, $Server.Id
Write-Host 'All desktop app checks passed.' -ForegroundColor Green
