import assert from 'node:assert/strict';
import { beforeEach, describe, it, mock } from 'node:test';

import ImageProxy from '@server/lib/imageproxy';
import express from 'express';
import request from 'supertest';
import avatarproxyRoutes from './avatarproxy';

const getImageMock = mock.method(
  ImageProxy.prototype,
  'getImage',
  async (imagePath: string) => ({
    imageBuffer: Buffer.from('fake-image-bytes'),
    meta: {
      revalidateAfter: 3600,
      curRevalidate: 3600,
      isStale: false,
      etag: 'mock-etag',
      extension: 'jpeg',
      cacheKey: imagePath,
      cacheMiss: true,
    },
  })
);

const app = express();
app.use('/avatarproxy', avatarproxyRoutes);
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

describe('GET /avatarproxy/:source/:id', () => {
  beforeEach(() => getImageMock.mock.resetCalls());

  it('serves Plex and Gravatar pictures', async () => {
    const md5 = 'a'.repeat(32);

    for (const [path, url] of [
      [
        '/avatarproxy/plex/0123456789abcdef?c=1700000000',
        'https://plex.tv/users/0123456789abcdef/avatar?c=1700000000',
      ],
      [
        '/avatarproxy/plex/0123456789abcdef?c=x%26y',
        'https://plex.tv/users/0123456789abcdef/avatar',
      ],
      [
        `/avatarproxy/gravatar/${md5}`,
        `https://gravatar.com/avatar/${md5}?default=mm&size=200`,
      ],
    ]) {
      const res = await request(app).get(path);
      assert.strictEqual(res.status, 200, path);
      assert.strictEqual(res.headers['content-type'], 'image/jpeg');
      assert.strictEqual(res.headers['os-cache-key'], url);
    }
  });

  it('rejects other sources and ids', async () => {
    for (const path of [
      '/avatarproxy/other/0123456789abcdef',
      '/avatarproxy/plex/not-hex',
      '/avatarproxy/plex/..%2F..%2Fapi',
      '/avatarproxy/gravatar/abc',
    ]) {
      const res = await request(app).get(path);
      assert.strictEqual(res.status, 400, path);
    }

    assert.strictEqual(getImageMock.mock.callCount(), 0);
  });
});
