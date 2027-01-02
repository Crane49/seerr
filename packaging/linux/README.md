# Seerr for Raspberry Pi

This folder runs this fork's version of Seerr on a Raspberry Pi with Docker. The image is `ghcr.io/crane49/seerr`, built for 64-bit ARM.

Don't swap in the official Seerr image. This fork makes its own database changes, which the official image doesn't have.

## What you need

- **A 64-bit system.** `dpkg --print-architecture` must print `arm64`. If it prints `armhf`, the system is 32-bit and the image won't run, even if `uname -m` says `aarch64`.
- **Docker with Compose.** `docker compose version` must print a version.

## Installing

1. Make a folder for Seerr on the Pi, download [`compose.yaml`](compose.yaml) into it, and create the data folder. Seerr runs as user 1000, so that user has to own it.

   ```bash
   mkdir -p ~/seerr/config && cd ~/seerr
   curl -fLO https://raw.githubusercontent.com/Crane49/seerr/develop/packaging/linux/compose.yaml
   sudo chown -R 1000:1000 config
   ```

2. Set `TZ` in `compose.yaml` to your time zone.
3. Start Seerr with `docker compose up -d`, then open `http://<pi address>:5055`.

## Moving from Windows

Run only one Seerr at a time, so requests and notifications aren't handled twice.

1. On the PC, stop the service from an admin PowerShell: `& "C:\Program Files\Seerr\seerr-service.exe" stop`. Recent changes can be missed if it is still running.
2. Copy `settings.json`, the whole `db` folder, and `anime-list.xml` if present from `C:\ProgramData\Seerr` into the Pi's `config` folder. Keep this copy private, because `settings.json` holds your API keys.
3. Run `sudo chown -R 1000:1000 config`, then `docker compose up -d`.
4. In Seerr's settings, check the Plex, Radarr and Sonarr addresses. `localhost` now means the Seerr container, not the PC or the Pi, so use the Pi's or PC's network address, even for Plex on the same Pi.
5. Update the Application URL, which is used in sign-in links.

The Windows data is only copied, so you can go back by stopping Seerr on the Pi and starting the Windows service. Anything requested on the Pi in the meantime won't be there. The Windows service also starts again when the PC restarts, so set it to **Disabled** in `services.msc` once the move is final.

## Updating

Seerr checks this fork's releases and shows when it is out of date. The image is published from the same release tag as the Windows installer and can appear a few minutes before or after it.

```bash
cd ~/seerr
docker compose pull
docker compose up -d
```

Your data stays in `config`. Copy that folder first if you want to be able to go back, because a newer version can change the database.

## Building the image

The **Raspberry Pi Image** workflow builds the image and tests it with `test-image.sh`. A `win-v*` tag also publishes it, as that version and as `latest`. The publish job fails if the image can't be pulled without a GitHub login, and says how to make the package public. This should only come up on the first release, if at all.

Other runs keep the image as a download on the run for 7 days.
