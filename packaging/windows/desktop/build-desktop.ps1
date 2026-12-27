<#
.SYNOPSIS
  Compiles the Seerr desktop app with the C# compiler that is part of Windows.
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$OutDir,
  # Where the WebView2 SDK is downloaded to and reused from.
  [Parameter(Mandatory)][string]$Downloads,
  [string]$WebView2Version = '1.0.4443.33',
  [string]$WebView2Sha256 = 'a570cb0767db31c525040c4f889aa32cedbd71ff92d5fc2e0e98b85f9530d44b'
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
. (Join-Path $PSScriptRoot '..\common.ps1')

New-Item -ItemType Directory -Force -Path $OutDir, $Downloads | Out-Null
$webView2Zip = Join-Path $Downloads "webview2-$WebView2Version.zip"
Get-VerifiedDownload "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$WebView2Version/microsoft.web.webview2.$WebView2Version.nupkg" $webView2Zip $WebView2Sha256
$webView2 = Join-Path $Downloads "webview2-$WebView2Version"
if (-not (Test-Path $webView2)) { Expand-Archive -Path $webView2Zip -DestinationPath $webView2 -Force }
$webView2Dlls = @('Microsoft.Web.WebView2.Core.dll', 'Microsoft.Web.WebView2.WinForms.dll') |
  ForEach-Object { Join-Path $webView2 "lib\net462\$_" }
Copy-Item -Force $webView2Dlls $OutDir
Copy-Item -Force (Join-Path $webView2 'runtimes\win-x64\native\WebView2Loader.dll') $OutDir
Copy-Item -Force (Join-Path $webView2 'LICENSE.txt') (Join-Path $OutDir 'WebView2-LICENSE.txt')
Copy-Item -Force (Join-Path $PSScriptRoot 'Seerr.exe.config') $OutDir
$icon = Join-Path $PSScriptRoot '..\seerr.ico' -Resolve
Invoke-Checked "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" (@(
    '/nologo', '/target:winexe', '/platform:x64', '/optimize+', '/warnaserror+',
    "/out:$(Join-Path $OutDir 'Seerr.exe')",
    "/win32icon:$icon",
    "/win32manifest:$(Join-Path $PSScriptRoot 'app.manifest')",
    "/resource:$icon,seerr.ico",
    "/resource:$(Join-Path $PSScriptRoot '..\..\..\public\android-chrome-192x192.png' -Resolve),logo.png",
    '/reference:System.Net.Http.dll', '/reference:System.Xml.Linq.dll'
  ) + ($webView2Dlls | ForEach-Object { "/reference:$_" }) + (Join-Path $PSScriptRoot 'Seerr.cs'))
