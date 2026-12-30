import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';

import { getSettings } from '@server/lib/settings';
import type { Express } from 'express';
import express from 'express';
import request from 'supertest';
import beaconarrRoutes from './beaconarr';

let app: Express;

beforeEach((t) => {
  const settings = getSettings();
  settings.beaconarr = { url: '' };
  if ('mock' in t) {
    t.mock.method(settings, 'save', async () => undefined);
  }

  app = express();
  app.use(express.json());
  app.use('/beaconarr', beaconarrRoutes);
  app.use(
    (
      err: { status?: number; message?: string },
      _req: express.Request,
      res: express.Response,
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      _next: express.NextFunction
    ) => {
      res.status(err.status ?? 500).json({ message: err.message });
    }
  );
});

afterEach(() => {
  getSettings().beaconarr = { url: '' };
});

const save = (url: unknown) => request(app).post('/beaconarr').send({ url });

describe('POST /settings/beaconarr', () => {
  for (const [given, saved] of [
    ['http://192.168.1.10:8088/', 'http://192.168.1.10:8088'],
    [' https://example.com/beaconarr// ', 'https://example.com/beaconarr'],
    ['http://pi:8088/#title/movie/550', 'http://pi:8088'],
    ['', ''],
  ]) {
    it(`saves "${given}" as "${saved}"`, async () => {
      const res = await save(given);

      assert.strictEqual(res.status, 200);
      assert.deepStrictEqual((await request(app).get('/beaconarr')).body, {
        url: saved,
      });
    });
  }

  for (const given of ['javascript:alert(1)', 'pi:8088', 'example', 5]) {
    it(`refuses ${JSON.stringify(given)}`, async () => {
      assert.strictEqual((await save(given)).status, 400);
      assert.strictEqual(getSettings().beaconarr.url, '');
    });
  }

  it('is not part of the settings shown without signing in', async () => {
    await save('http://192.168.1.10:8088');

    assert.ok(
      !JSON.stringify(getSettings().fullPublicSettings).includes('8088')
    );
  });
});
