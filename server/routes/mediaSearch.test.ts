import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, describe, it } from 'node:test';

import TheMovieDb from '@server/api/themoviedb';
import type { TmdbTvDetails } from '@server/api/themoviedb/interfaces';
import {
  MediaRequestStatus,
  MediaStatus,
  MediaType,
} from '@server/constants/media';
import { getRepository } from '@server/datasource';
import Media from '@server/entity/Media';
import { MediaRequest } from '@server/entity/MediaRequest';
import { User } from '@server/entity/User';
import type { RadarrSettings, SonarrSettings } from '@server/lib/settings';
import { getSettings } from '@server/lib/settings';
import { checkUser } from '@server/middleware/auth';
import { setupTestDb } from '@server/test/db';
import type { Express } from 'express';
import express from 'express';
import session from 'express-session';
import request from 'supertest';
import authRoutes from './auth';
import mediaRoutes from './media';

Object.defineProperty(TheMovieDb.prototype, 'getTvShow', {
  get() {
    return async () =>
      ({ external_ids: { tvdb_id: 81189 } }) as unknown as TmdbTvDetails;
  },
  set() {},
  configurable: true,
});

/** Every write the fake Radarr/Sonarr received, in order. */
let writes: { call: string; body: unknown }[] = [];
let movies: object[] = [];
let series: object[] = [];
let episodes: object[] = [];
let commandStatus = 201;

const movie = {
  id: 7,
  tmdbId: 550,
  title: 'Fight Club',
  hasFile: false,
  isAvailable: true,
  monitored: true,
};
const show = { id: 3, tvdbId: 81189, title: 'Breaking Bad', monitored: true };
const aired = {
  id: 11,
  monitored: true,
  hasFile: false,
  airDateUtc: '2008-01-20T00:00:00Z',
};
const upcoming = { ...aired, id: 12, airDateUtc: '2999-01-01T00:00:00Z' };

function createArr() {
  const arr = express();
  arr.use(express.json());
  arr.use((req, _res, next) => {
    if (req.method !== 'GET') {
      writes.push({
        // 4K and 3D servers are told apart by their base URL
        call: `${req.method} ${req.path.replace('/api/v3', '')}`,
        body: req.body,
      });
    }
    next();
  });
  arr.get(/\/movie$/, (_req, res) => {
    res.json(movies);
  });
  arr.get(/\/series$/, (_req, res) => {
    res.json(series);
  });
  arr.get(/\/episode$/, (_req, res) => {
    res.json(episodes);
  });
  arr.post(/\/command$/, (_req, res) => {
    res.status(commandStatus).json({});
  });
  arr.use((_req, res) => {
    res.json({});
  });
  return arr;
}

let app: Express;
let arrServer: Server;

before(async () => {
  app = express();
  app.use(express.json());
  app.use(
    session({ secret: 'test-secret', resave: false, saveUninitialized: false })
  );
  app.use(checkUser);
  app.use('/auth', authRoutes);
  app.use('/media', mediaRoutes);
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
  arrServer = createArr().listen(0);
  await new Promise((resolve) => arrServer.once('listening', resolve));
});

beforeEach(() => {
  writes = [];
  movies = [movie];
  series = [show];
  episodes = [aired, upcoming];
  commandStatus = 201;
  const server = {
    id: 0,
    hostname: 'localhost',
    port: (arrServer.address() as AddressInfo).port,
    apiKey: 'test-key',
    useSsl: false,
    is4k: false,
    isDefault: true,
  };
  getSettings().radarr = [
    server as RadarrSettings,
    { ...server, id: 1, is3d: true, baseUrl: '/3d' } as RadarrSettings,
  ];
  getSettings().sonarr = [server as SonarrSettings];
});

after(() => {
  getSettings().radarr = [];
  getSettings().sonarr = [];
  arrServer.close();
});

setupTestDb();

async function loginAs(email: string) {
  getSettings().main.localLogin = true;
  const agent = request.agent(app);
  const res = await agent
    .post('/auth/local')
    .send({ email, password: 'test1234' });
  assert.strictEqual(res.status, 200);
  return agent;
}

const saveMedia = (mediaType: MediaType) =>
  getRepository(Media).save(
    new Media({
      mediaType,
      tmdbId: mediaType === MediaType.MOVIE ? 550 : 1396,
      status: MediaStatus.PROCESSING,
      status4k: MediaStatus.UNKNOWN,
    })
  );

const search = async (
  media: Media,
  {
    email = 'admin@seerr.dev',
    ...body
  }: { email?: string; is3d?: boolean } = {}
) => (await loginAs(email)).post(`/media/${media.id}/search`).send(body);

const movieSearch = {
  call: 'POST /command',
  body: { name: 'MoviesSearch', movieIds: [7] },
};

describe('POST /media/:id/search', () => {
  it('searches again for a movie', async () => {
    const res = await search(await saveMedia(MediaType.MOVIE));

    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(res.body, { result: 'started' });
    assert.deepStrictEqual(writes, [movieSearch]);
  });

  it('uses the 3D server for the 3D version', async () => {
    await search(await saveMedia(MediaType.MOVIE), { is3d: true });

    assert.deepStrictEqual(
      writes.map(({ call }) => call),
      ['POST /3d/command']
    );
  });

  it('monitors the movie again if that was turned off', async () => {
    movies = [{ ...movie, monitored: false }];
    await search(await saveMedia(MediaType.MOVIE));

    assert.deepStrictEqual(writes, [
      { call: 'PUT /movie/editor', body: { movieIds: [7], monitored: true } },
      movieSearch,
    ]);
  });

  it('does not search for an unreleased or downloaded movie', async () => {
    const media = await saveMedia(MediaType.MOVIE);

    movies = [{ ...movie, isAvailable: false }];
    assert.strictEqual((await search(media)).body.result, 'unreleased');
    movies = [{ ...movie, hasFile: true }];
    assert.strictEqual((await search(media)).body.result, 'nothing_missing');
    assert.deepStrictEqual(writes, []);
  });

  it('searches again for the missing episodes of a series', async () => {
    const res = await search(await saveMedia(MediaType.TV));

    assert.deepStrictEqual(res.body, { result: 'started' });
    assert.deepStrictEqual(writes, [
      {
        call: 'POST /command',
        body: { name: 'MissingEpisodeSearch', seriesId: 3 },
      },
    ]);
  });

  it('monitors the series again if that was turned off', async () => {
    series = [{ ...show, monitored: false }];
    await search(await saveMedia(MediaType.TV));

    assert.deepStrictEqual(writes[0], {
      call: 'PUT /series/editor',
      body: { seriesIds: [3], monitored: true },
    });
    assert.strictEqual(writes.length, 2);
  });

  it('does not search when no aired episode is missing', async () => {
    const media = await saveMedia(MediaType.TV);

    episodes = [{ ...aired, hasFile: true }, upcoming];
    assert.strictEqual((await search(media)).body.result, 'unreleased');
    episodes = [
      { ...aired, hasFile: true },
      { ...aired, monitored: false },
    ];
    assert.strictEqual((await search(media)).body.result, 'nothing_missing');
    assert.deepStrictEqual(writes, []);
  });

  it('reports a title that is gone, and a search that failed', async () => {
    const media = await saveMedia(MediaType.MOVIE);

    commandStatus = 500;
    assert.strictEqual((await search(media)).status, 500);
    movies = [];
    assert.strictEqual((await search(media)).status, 404);
  });

  it('lets users search only for versions they have an approved request for', async () => {
    const email = 'demo@seerr.dev';
    const media = await saveMedia(MediaType.MOVIE);
    const requestedBy = await getRepository(User).findOneByOrFail({ email });
    // Without listeners, as those would send the request to Radarr
    const requests = getRepository(MediaRequest)
      .createQueryBuilder()
      .callListeners(false);

    assert.strictEqual((await search(media, { email })).status, 403);
    await requests
      .clone()
      .insert()
      .values({
        type: MediaType.MOVIE,
        media,
        requestedBy,
        status: MediaRequestStatus.PENDING,
        is4k: false,
        is3d: false,
      })
      .execute();
    assert.strictEqual((await search(media, { email })).status, 403);
    await requests
      .clone()
      .update()
      .set({ status: MediaRequestStatus.APPROVED })
      .execute();
    assert.strictEqual(
      (await search(media, { email, is3d: true })).status,
      403
    );
    assert.deepStrictEqual(writes, []);
    assert.strictEqual((await search(media, { email })).status, 200);
  });
});
