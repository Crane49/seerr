import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, describe, it } from 'node:test';

import TheMovieDb from '@server/api/themoviedb';
import type { TmdbTvDetails } from '@server/api/themoviedb/interfaces';
import { IssueType } from '@server/constants/issue';
import { MediaStatus, MediaType } from '@server/constants/media';
import { getRepository } from '@server/datasource';
import Issue from '@server/entity/Issue';
import Media from '@server/entity/Media';
import { MediaReplacement } from '@server/entity/MediaReplacement';
import Season from '@server/entity/Season';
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
let writes: { call: string; body?: unknown }[] = [];
let failing: string[] = [];
let movieHistory: object[] = [];

const grab = (id: number, downloadId: string) => ({
  id,
  eventType: 'grabbed',
  downloadId,
  data: {},
});
const imported = (id: number, downloadId: string, fileId: number) => ({
  id,
  eventType: 'downloadFolderImported',
  downloadId,
  data: { fileId: String(fileId) },
});
const episode = (
  id: number,
  seasonNumber: number,
  episodeNumber: number,
  episodeFileId: number
) => ({
  id,
  seasonNumber,
  episodeNumber,
  episodeFileId,
  title: `Episode ${episodeNumber}`,
});

function createArr() {
  const arr = express();
  arr.use(express.json());
  arr.use((req, res, next) => {
    const call = `${req.method} ${req.path.replace('/api/v3', '')}`;
    if (req.method !== 'GET') {
      writes.push({ call, body: req.body });
    }
    return failing.includes(call) ? res.status(500).json({}) : next();
  });

  arr.get('/api/v3/movie', (_req, res) => {
    res.json([
      {
        id: 7,
        tmdbId: 550,
        title: 'Fight Club',
        movieFile: {
          id: 70,
          relativePath: 'Fight.Club.mkv',
          size: 1000,
          quality: { quality: { name: 'Bluray-1080p' } },
        },
      },
    ]);
  });
  arr.get('/api/v3/history/movie', (_req, res) => {
    res.json(movieHistory);
  });
  arr.get('/api/v3/series', (_req, res) => {
    res.json([{ id: 3, tvdbId: 81189, title: 'Breaking Bad' }]);
  });
  arr.get('/api/v3/episodefile', (_req, res) => {
    res.json([
      { id: 201, seasonNumber: 2, relativePath: 'S02E01.mkv', size: 1 },
      { id: 102, seasonNumber: 1, relativePath: 'S01E02-E03.mkv', size: 1 },
      { id: 101, seasonNumber: 1, relativePath: 'S01E01.mkv', size: 1 },
    ]);
  });
  arr.get('/api/v3/episode', (_req, res) => {
    res.json([
      episode(11, 1, 1, 101),
      episode(12, 1, 2, 102),
      episode(13, 1, 3, 102),
      episode(21, 2, 1, 201),
      episode(22, 2, 2, 0),
    ]);
  });
  arr.get('/api/v3/history/series', (_req, res) => {
    res.json([
      imported(5, 'other', 101),
      imported(4, 'double', 102),
      grab(2, 'other'),
      grab(1, 'double'),
    ]);
  });
  arr.use((_req, res) => {
    res.json({});
  });
  return arr;
}

let app: Express;
let arrServer: Server;

function createApp() {
  const app = express();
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
  return app;
}

before(async () => {
  app = createApp();
  arrServer = createArr().listen(0);
  await new Promise((resolve) => arrServer.once('listening', resolve));
});

beforeEach(() => {
  writes = [];
  failing = [];
  // The movie was downloaded twice; file 70 came from the second grab
  movieHistory = [
    imported(4, 'second', 70),
    grab(3, 'second'),
    imported(2, 'first', 60),
    grab(1, 'first'),
  ];
  const server = {
    id: 0,
    hostname: 'localhost',
    port: (arrServer.address() as AddressInfo).port,
    apiKey: 'test-key',
    useSsl: false,
    is4k: false,
    isDefault: true,
  };
  getSettings().radarr = [server as RadarrSettings];
  getSettings().sonarr = [server as SonarrSettings];
});

after(() => {
  getSettings().radarr = [];
  getSettings().sonarr = [];
  arrServer.close();
});

setupTestDb();

async function loginAs(email: string, password = 'test1234') {
  getSettings().main.localLogin = true;
  const agent = request.agent(app);
  const res = await agent.post('/auth/local').send({ email, password });
  assert.strictEqual(res.status, 200);
  return agent;
}

const saveMovie = () =>
  getRepository(Media).save(
    new Media({
      mediaType: MediaType.MOVIE,
      tmdbId: 550,
      status: MediaStatus.AVAILABLE,
      status4k: MediaStatus.UNKNOWN,
      serviceId: 0,
    })
  );

const saveShow = () =>
  getRepository(Media).save(
    new Media({
      mediaType: MediaType.TV,
      tmdbId: 1396,
      status: MediaStatus.AVAILABLE,
      status4k: MediaStatus.UNKNOWN,
      serviceId: 0,
      seasons: [1, 2].map(
        (seasonNumber) =>
          new Season({
            seasonNumber,
            status: MediaStatus.AVAILABLE,
            status4k: MediaStatus.UNKNOWN,
          })
      ),
    })
  );

const reload = (media: Media) =>
  getRepository(Media).findOneOrFail({ where: { id: media.id } });

describe('POST /media/:id/replace', () => {
  it('deletes the movie file, blocks the release it came from, then searches', async () => {
    const media = await saveMovie();
    const agent = await loginAs('admin@seerr.dev');
    const res = await agent
      .post(`/media/${media.id}/replace`)
      .send({ fileId: 70 });

    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(res.body, {
      releaseBlocked: true,
      searchStarted: true,
    });
    assert.deepStrictEqual(
      writes.map(({ call }) => call),
      [
        'DELETE /moviefile/70',
        'PUT /movie/editor',
        'POST /history/failed/3',
        'POST /command',
      ]
    );
    assert.deepStrictEqual(writes[1].body, { movieIds: [7], monitored: true });
    assert.deepStrictEqual(writes[3].body, {
      name: 'MoviesSearch',
      movieIds: [7],
    });
    assert.strictEqual((await reload(media)).status, MediaStatus.PROCESSING);
  });

  it('blocks nothing when the history of the file is unknown', async () => {
    movieHistory = [imported(2, 'first', 60), grab(1, 'first')];
    const media = await saveMovie();
    const agent = await loginAs('admin@seerr.dev');
    const res = await agent
      .post(`/media/${media.id}/replace`)
      .send({ fileId: 70 });

    assert.deepStrictEqual(res.body, {
      releaseBlocked: false,
      searchStarted: true,
    });
    assert.ok(!writes.some(({ call }) => call.includes('/history/failed')));
  });

  it('changes nothing else when the file cannot be deleted', async () => {
    failing = ['DELETE /moviefile/70'];
    const media = await saveMovie();
    const agent = await loginAs('admin@seerr.dev');
    const res = await agent
      .post(`/media/${media.id}/replace`)
      .send({ fileId: 70 });

    assert.strictEqual(res.status, 500);
    assert.strictEqual(writes.length, 1);
    assert.strictEqual((await reload(media)).status, MediaStatus.AVAILABLE);
  });

  it('still searches and reports it when the release cannot be blocked', async () => {
    failing = ['POST /history/failed/3', 'PUT /movie/editor'];
    const media = await saveMovie();
    const agent = await loginAs('admin@seerr.dev');
    const res = await agent
      .post(`/media/${media.id}/replace`)
      .send({ fileId: 70 });

    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(res.body, {
      releaseBlocked: false,
      searchStarted: true,
    });
  });

  it('replaces one episode file and leaves the rest of the series alone', async () => {
    const media = await saveShow();
    const agent = await loginAs('admin@seerr.dev');
    const res = await agent
      .post(`/media/${media.id}/replace`)
      .send({ fileId: 102 });

    assert.strictEqual(res.status, 200);
    // The file holds two episodes, so both need a new copy
    assert.deepStrictEqual(writes, [
      { call: 'DELETE /episodefile/102', body: undefined },
      {
        call: 'PUT /episode/monitor',
        body: { episodeIds: [12, 13], monitored: true },
      },
      { call: 'POST /history/failed/1', body: {} },
      {
        call: 'POST /command',
        body: { name: 'EpisodeSearch', episodeIds: [12, 13] },
      },
    ]);

    const updated = await reload(media);
    const status = (seasonNumber: number) =>
      updated.seasons.find((s) => s.seasonNumber === seasonNumber)?.status;
    assert.strictEqual(updated.status, MediaStatus.PARTIALLY_AVAILABLE);
    assert.strictEqual(status(1), MediaStatus.PARTIALLY_AVAILABLE);
    assert.strictEqual(status(2), MediaStatus.AVAILABLE);
  });

  it('refuses a file that does not belong to the title', async () => {
    const media = await saveMovie();
    const agent = await loginAs('admin@seerr.dev');
    const res = await agent
      .post(`/media/${media.id}/replace`)
      .send({ fileId: 999 });

    assert.strictEqual(res.status, 404);
    assert.deepStrictEqual(writes, []);
  });

  it('refuses users who cannot manage requests', async () => {
    const media = await saveMovie();
    const agent = await loginAs('demo@seerr.dev');
    const res = await agent
      .post(`/media/${media.id}/replace`)
      .send({ fileId: 70 });

    assert.strictEqual(res.status, 403);
    assert.deepStrictEqual(writes, []);
  });
});

describe('GET /media/:id/files', () => {
  it('lists episode files in order with the episodes they contain', async () => {
    const media = await saveShow();
    const agent = await loginAs('admin@seerr.dev');
    const res = await agent.get(`/media/${media.id}/files`);

    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(
      res.body.files.map((file: { id: number }) => file.id),
      [101, 102, 201]
    );
    assert.deepStrictEqual(res.body.files[1].episodes, [
      { episodeNumber: 2, title: 'Episode 2' },
      { episodeNumber: 3, title: 'Episode 3' },
    ]);
  });
});

describe('GET /media/replacements', () => {
  const replaceMovie = async (body: object = {}) => {
    const media = await saveMovie();
    const agent = await loginAs('admin@seerr.dev');
    const res = await agent
      .post(`/media/${media.id}/replace`)
      .send({ fileId: 70, ...body });
    return { media, agent, res };
  };

  it('records what was replaced, by whom and why', async () => {
    const media = await saveShow();
    const agent = await loginAs('admin@seerr.dev');
    const user = await getRepository(User).findOneByOrFail({
      email: 'admin@seerr.dev',
    });
    const issue = await getRepository(Issue).save(
      new Issue({ issueType: IssueType.VIDEO, media, createdBy: user })
    );
    const before = Date.now();
    await agent.post(`/media/${media.id}/replace`).send({
      fileId: 102,
      reason: 'wrong_language',
      reasonNote: 'dropped, as the reason says it all',
      issueId: issue.id,
    });

    const res = await agent.get('/media/replacements?afterId=0');

    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.hasMore, false);
    const [{ startedAt, createdAt, ...replacement }] = res.body.results;
    assert.deepStrictEqual(replacement, {
      id: 1,
      mediaType: 'tv',
      tmdbId: 1396,
      tvdbId: 81189,
      is4k: false,
      is3d: false,
      serviceId: 0,
      externalServiceId: 3,
      seasonNumber: 1,
      episodeNumbers: [2, 3],
      downloadId: 'double',
      releaseBlocked: true,
      searchStarted: true,
      reason: 'wrong_language',
      reasonNote: null,
      startedBy: { id: user.id, displayName: user.displayName },
      viaApiKey: false,
      issueId: issue.id,
    });
    assert.match(startedAt, /^\d{4}-\d\d-\d\dT[\d:.]+Z$/);
    assert.ok(Date.parse(startedAt) >= before);
    assert.ok(Date.parse(createdAt) >= Date.parse(startedAt));
    assert.ok(Date.parse(createdAt) <= Date.now());
  });

  it('records a movie without a reason, or a known download', async () => {
    movieHistory = [];
    const { agent } = await replaceMovie();
    const [replacement] = (await agent.get('/media/replacements')).body.results;

    assert.strictEqual(replacement.mediaType, 'movie');
    assert.strictEqual(replacement.externalServiceId, 7);
    assert.strictEqual(replacement.seasonNumber, null);
    assert.deepStrictEqual(replacement.episodeNumbers, []);
    for (const key of ['tvdbId', 'downloadId', 'reason', 'issueId']) {
      assert.strictEqual(replacement[key], null, key);
    }
  });

  it('keeps a note with the reason "other"', async () => {
    const { agent } = await replaceMovie({
      reason: 'other',
      reasonNote: ' No subtitles ',
    });
    const [replacement] = (await agent.get('/media/replacements')).body.results;

    assert.strictEqual(replacement.reason, 'other');
    assert.strictEqual(replacement.reasonNote, 'No subtitles');
  });

  it('refuses an unknown reason before anything is deleted', async () => {
    const { res } = await replaceMovie({ reason: 'nonsense' });

    assert.strictEqual(res.status, 400);
    assert.deepStrictEqual(writes, []);
  });

  it('ignores an issue that was reported for another title', async () => {
    const show = await saveShow();
    const user = await getRepository(User).findOneByOrFail({ id: 1 });
    const issue = await getRepository(Issue).save(
      new Issue({ issueType: IssueType.VIDEO, media: show, createdBy: user })
    );
    const { agent, res } = await replaceMovie({ issueId: issue.id });
    const [replacement] = (await agent.get('/media/replacements')).body.results;

    assert.strictEqual(res.status, 200);
    assert.strictEqual(replacement.issueId, null);
  });

  it('shows when the API key was used instead of a sign-in', async () => {
    getSettings().main.apiKey = 'the-api-key';
    const media = await saveMovie();
    await request(app)
      .post(`/media/${media.id}/replace`)
      .set('X-API-Key', 'the-api-key')
      .send({ fileId: 70 });
    const res = await request(app)
      .get('/media/replacements')
      .set('X-API-Key', 'the-api-key');

    assert.strictEqual(res.body.results[0].viaApiKey, true);
    assert.strictEqual(res.body.results[0].startedBy.id, 1);
  });

  it('records nothing when the file could not be deleted', async () => {
    failing = ['DELETE /moviefile/70'];
    const { agent } = await replaceMovie();

    assert.deepStrictEqual((await agent.get('/media/replacements')).body, {
      results: [],
      hasMore: false,
    });
  });

  it('still replaces the file when the record cannot be saved', async (t) => {
    t.mock.method(getRepository(MediaReplacement), 'save', () =>
      Promise.reject(new Error('disk full'))
    );
    const { media, agent, res } = await replaceMovie();

    assert.strictEqual(res.status, 200);
    assert.strictEqual((await reload(media)).status, MediaStatus.PROCESSING);
    assert.deepStrictEqual(
      (await agent.get('/media/replacements')).body.results,
      []
    );
  });

  it('keeps the record after the data of the title is cleared', async () => {
    const { media, agent } = await replaceMovie();
    await getRepository(Media).remove(await reload(media));

    const res = await agent.get('/media/replacements');
    assert.strictEqual(res.body.results.length, 1);
  });

  it('returns 100 at a time, oldest first, after the given ID', async () => {
    const { agent } = await replaceMovie();
    const repository = getRepository(MediaReplacement);
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { id, ...row } = await repository.findOneByOrFail({});
    await repository.insert(Array.from({ length: 100 }, () => ({ ...row })));

    const first = (await agent.get('/media/replacements')).body;
    assert.strictEqual(first.results.length, 100);
    assert.strictEqual(first.hasMore, true);
    const lastId = first.results[99].id;
    assert.strictEqual(lastId, first.results[0].id + 99);

    const second = (await agent.get(`/media/replacements?afterId=${lastId}`))
      .body;
    assert.deepStrictEqual(
      second.results.map((r: { id: number }) => r.id),
      [lastId + 1]
    );
    assert.strictEqual(second.hasMore, false);
  });

  it('refuses users who cannot manage requests', async () => {
    const agent = await loginAs('demo@seerr.dev');
    assert.strictEqual((await agent.get('/media/replacements')).status, 403);
  });
});
