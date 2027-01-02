import type { BeaconarrSettings } from '@server/lib/settings';
import { getSettings } from '@server/lib/settings';
import { Router } from 'express';

const beaconarrRoutes = Router();

/**
 * Cleans up an address for building links. Returns undefined unless it is an
 * http(s) address, as it ends up in a link that admins click.
 */
const normalizeUrl = (value: unknown): string | undefined => {
  if (typeof value !== 'string') {
    return undefined;
  }
  if (!value.trim()) {
    return '';
  }

  try {
    const { protocol, origin, pathname } = new URL(value.trim());

    return protocol === 'http:' || protocol === 'https:'
      ? `${origin}${pathname}`.replace(/\/+$/, '')
      : undefined;
  } catch {
    return undefined;
  }
};

beaconarrRoutes.get<never, BeaconarrSettings>('/', (_req, res) => {
  res.status(200).json(getSettings().beaconarr);
});

beaconarrRoutes.post<never, BeaconarrSettings, BeaconarrSettings>(
  '/',
  async (req, res, next) => {
    const url = normalizeUrl(req.body.url);

    if (url === undefined) {
      return next({
        status: 400,
        message: 'The address must start with http:// or https://.',
      });
    }

    const settings = getSettings();
    settings.beaconarr = { url };
    await settings.save();

    return res.status(200).json(settings.beaconarr);
  }
);

export default beaconarrRoutes;
