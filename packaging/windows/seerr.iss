; Inno Setup script for the Seerr Windows installer.
; Built by build.ps1, which passes /DAppVersion=... and /DStageDir=...

#ifndef AppVersion
  #define AppVersion "0.0.0-dev"
#endif
#ifndef StageDir
  #define StageDir "out\stage"
#endif

#define AppName "Seerr"
#define AppPort "5055"
#define ServiceExe "seerr-service.exe"
#define DesktopExe "desktop\Seerr.exe"
; Same id as in desktop\Seerr.cs, so shortcuts and the window share a taskbar button.
#define DesktopAppId "Seerr.Desktop"

[Setup]
AppId={{6B7B2B8E-3E43-4F7C-9C1E-5EE2C0A7D5B1}
AppName={#AppName}
AppVersion={#AppVersion}
AppVerName={#AppName} {#AppVersion}
AppPublisher=Seerr (community Windows build)
AppPublisherURL=https://github.com/Crane49/seerr
AppSupportURL=https://github.com/Crane49/seerr/issues
DefaultDirName={autopf}\{#AppName}
DefaultGroupName={#AppName}
DisableProgramGroupPage=yes
LicenseFile=..\..\LICENSE
OutputBaseFilename=Seerr-Setup-{#AppVersion}
SetupIconFile=seerr.ico
UninstallDisplayIcon={app}\seerr.ico
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
PrivilegesRequired=admin
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
CloseApplications=no

[Tasks]
Name: "desktopicon"; Description: "Put a Seerr icon on the desktop"; GroupDescription: "Shortcuts:"
Name: "firewall"; Description: "Allow other devices on my home network to open Seerr (port {#AppPort})"; GroupDescription: "Network:"

[Dirs]
; Settings, database, logs and image cache live here and survive uninstall/upgrade.
Name: "{commonappdata}\{#AppName}"; Flags: uninsneveruninstall

[Files]
Source: "{#StageDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "seerr.ico"; DestDir: "{app}"; Flags: ignoreversion

[InstallDelete]
; Before the desktop app, this shortcut opened the browser.
Type: files; Name: "{group}\Open Seerr.lnk"

[INI]
Filename: "{app}\Open Seerr.url"; Section: "InternetShortcut"; Key: "URL"; String: "http://localhost:{#AppPort}"

[Icons]
Name: "{group}\Seerr"; Filename: "{app}\{#DesktopExe}"; AppUserModelID: "{#DesktopAppId}"
Name: "{autodesktop}\Seerr"; Filename: "{app}\{#DesktopExe}"; AppUserModelID: "{#DesktopAppId}"; Tasks: desktopicon
Name: "{group}\Open Seerr in browser"; Filename: "{app}\Open Seerr.url"; IconFilename: "{app}\seerr.ico"
Name: "{group}\Seerr data folder"; Filename: "{commonappdata}\{#AppName}"
Name: "{group}\Uninstall Seerr"; Filename: "{uninstallexe}"

[Registry]
; Register the app's own identity, so Windows shows its name and icon on notifications.
Root: HKLM; Subkey: "Software\Classes\AppUserModelId\{#DesktopAppId}"; ValueType: string; ValueName: "DisplayName"; ValueData: "Seerr"; Flags: uninsdeletekey
Root: HKLM; Subkey: "Software\Classes\AppUserModelId\{#DesktopAppId}"; ValueType: string; ValueName: "IconUri"; ValueData: "{app}\app\public\android-chrome-192x192.png"
; Show the tray icon after every sign-in. The app's "Start with Windows" switch turns this off per user.
Root: HKLM; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "Seerr"; ValueData: """{app}\{#DesktopExe}"" --tray"; Flags: uninsdeletevalue
; 3.5.2-win.10 created this one from the app.
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: none; ValueName: "Seerr"; Flags: dontcreatekey uninsdeletevalue

[Run]
; Let the Local Service account write to the data folder.
Filename: "{sys}\icacls.exe"; Parameters: """{commonappdata}\{#AppName}"" /grant *S-1-5-19:(OI)(CI)M /T /Q"; Flags: runhidden waituntilterminated; StatusMsg: "Setting folder permissions..."
Filename: "{app}\{#ServiceExe}"; Parameters: "install"; Flags: runhidden waituntilterminated; StatusMsg: "Registering the Seerr service..."
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall delete rule name=""Seerr"""; Flags: runhidden waituntilterminated; Tasks: firewall
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall add rule name=""Seerr"" dir=in action=allow protocol=TCP localport={#AppPort} profile=private,domain"; Flags: runhidden waituntilterminated; Tasks: firewall
Filename: "{app}\{#ServiceExe}"; Parameters: "start"; Flags: runhidden waituntilterminated; StatusMsg: "Starting Seerr..."
Filename: "{app}\{#DesktopExe}"; Parameters: "--tray"; Flags: nowait runasoriginaluser
Filename: "{app}\{#DesktopExe}"; Description: "Open Seerr"; Flags: postinstall nowait skipifsilent

[UninstallRun]
Filename: "{sys}\taskkill.exe"; Parameters: "/F /T /IM Seerr.exe"; Flags: runhidden waituntilterminated; RunOnceId: "CloseDesktopApp"
Filename: "{app}\{#ServiceExe}"; Parameters: "stopwait"; Flags: runhidden waituntilterminated; RunOnceId: "StopService"
Filename: "{app}\{#ServiceExe}"; Parameters: "uninstall"; Flags: runhidden waituntilterminated; RunOnceId: "RemoveService"
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall delete rule name=""Seerr"""; Flags: runhidden waituntilterminated; RunOnceId: "RemoveFirewall"

[UninstallDelete]
Type: files; Name: "{app}\Open Seerr.url"

[Code]
// On upgrade, close the desktop app, then stop and unregister the existing service so its files can be replaced.
function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  ServiceExePath: String;
  ResultCode: Integer;
begin
  Result := '';
  Exec(ExpandConstant('{sys}\taskkill.exe'), '/F /T /IM Seerr.exe', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  ServiceExePath := ExpandConstant('{app}\{#ServiceExe}');
  if FileExists(ServiceExePath) then
  begin
    Exec(ServiceExePath, 'stopwait', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
    Exec(ServiceExePath, 'uninstall', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  end;
end;
