# Seerr for Windows

This folder builds `Seerr-Setup-<version>.exe`, a normal Windows installer that runs Seerr as a background service. You don't need Docker or a separate Node.js install.

## What the installer does

- Installs Seerr, its own Node.js 24 runtime and the [WinSW](https://github.com/winsw/winsw) service wrapper to `C:\Program Files\Seerr`.
- Registers a **Seerr** Windows service. It starts automatically at boot, restarts if it crashes, and runs as the low-privilege `Local Service` account.
- Keeps settings, the database, logs and the image cache in `C:\ProgramData\Seerr`. This folder is kept when you upgrade or uninstall.
- Serves Seerr on port **5055**. It can optionally add a Windows Firewall rule so other devices on your home network can reach it.
- Installs the Seerr desktop app, with shortcuts on the desktop and in the Start menu.

To upgrade, run a newer installer over the top. It stops the service, replaces the program files and starts it again. Your data is not touched.

## The desktop app

The **Seerr** shortcut opens Seerr in its own window instead of a browser tab. The app is only a window onto the service, so Seerr keeps working for other devices when it is closed.

- The minimize and close buttons send the window to the system tray, next to the clock. Click the tray icon to bring it back.
- The tray icon appears when you sign in to Windows and right after installing or upgrading, without opening a window.
- Right-click the tray icon to open your requests, open Seerr in a browser, turn off **Start with Windows**, or quit.
- Links to other sites open in your default browser. Plex sign-in opens in a small Seerr window.
- If the service isn't running, the app waits for it and offers to start it.

Windows knows the app by its own identity, `Seerr.Desktop`, so it has its own taskbar button and notifications instead of sharing the browser's.

The app uses the Microsoft Edge WebView2 Runtime, which is part of Windows 11 and most Windows 10 PCs. It keeps its own sign-in, separate from your browser, in `%LOCALAPPDATA%\Seerr\Desktop`.

## Managing the service

From an admin PowerShell:

```powershell
& "C:\Program Files\Seerr\seerr-service.exe" status
& "C:\Program Files\Seerr\seerr-service.exe" restart
```

Or use **Services** (`services.msc`) and look for "Seerr". Service logs are in `C:\ProgramData\Seerr\logs\service`, and Seerr's own logs are in `C:\ProgramData\Seerr\logs`.

To change the port, edit `PORT` in `C:\Program Files\Seerr\seerr-service.xml`, then restart the service.

## Moving from another install (Docker, Raspberry Pi, etc.)

1. Stop the old Seerr.
2. Stop the Windows service: `seerr-service.exe stop`.
3. Copy the old `config` folder's contents (`settings.json`, the `db` folder, and `anime-list.xml` if present) into `C:\ProgramData\Seerr`, replacing what's there.
4. Start the service again. Database migrations from older versions run automatically on first start.

## Building the installer

The **Windows Installer** GitHub Actions workflow builds it on every `v*` tag. You can also run it by hand from the Actions tab and download the `.exe` from the run's artifacts.

To build locally on Windows you need Node.js 24, pnpm 10, git and Inno Setup 6 (`winget install JRSoftware.InnoSetup`). Then run:

```powershell
pwsh packaging\windows\build.ps1
```

The desktop app in `desktop\` is compiled with the C# compiler that is part of Windows, so it needs nothing extra. `test-desktop.ps1` checks its window and tray behavior against a stand-in server. `test-installer.ps1` installs and upgrades Seerr for real, so only run it on a throwaway machine such as a GitHub runner.

The output goes to `packaging\windows\out\`. Use `-SkipInstaller` to stage the files without compiling the installer, or `-Version 3.5.2` to set the version label.
