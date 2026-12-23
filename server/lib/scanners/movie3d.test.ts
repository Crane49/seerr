import type { PlexLibraryItem, PlexMetadata } from '@server/api/plexapi';
import PlexAPI from '@server/api/plexapi';
import type { RadarrMovie } from '@server/api/servarr/radarr';
import RadarrAPI from '@server/api/servarr/radarr';
import {
  MediaRequestStatus,
  MediaStatus,
  MediaType,
} from '@server/constants/media';
import { MediaServerType } from '@server/constants/server';
import { getRepository } from '@server/datasource';
import Media from '@server/entity/Media';
import MediaRequest from '@server/entity/MediaRequest';
import { User } from '@server/entity/User';
import availabilitySync from '@server/lib/availabilitySync';
import { plexFullScanner } from '@server/lib/scanners/plex';
import { radarrScanner } from '@server/lib/scanners/radarr';
import type { RadarrSettings } from '@server/lib/settings';
import { getSettings } from '@server/lib/settings';
import { setupTestDb } from '@server/test/db';
import { runWithMockTimers } from '@server/test/runWithMockTimers';
import assert from 'node:assert/strict';
import { beforeEach, describe, it, mock } from 'node:test';

const TMDB_ID = 19995;
const STANDARD = 0;
const SERVER_3D = 1;
const ports = { [STANDARD]: 7878, [SERVER_3D]: 7879 };

// Movies held by each Radarr server, by port
let radarrMovies: Record<number, RadarrMovie[]> = {};
let plexItems: PlexLibraryItem[] = [];
let plexKeys: string[] = [];

const stub = (prototype: object, name: string, fn: unknown) =>
  Object.defineProperty(prototype, name, {
    get: () => fn,
    set() {},
    configurable: true,
  });

const portOf = (api: unknown) =>
  Number(
    new URL(
      (api as { axios: { defaults: { baseURL: string } } }).axios.defaults
        .baseURL
    ).port
  );

stub(RadarrAPI.prototype, 'getMovies', async function (this: RadarrAPI) {
  return radarrMovies[portOf(this)] ?? [];
});
stub(
  RadarrAPI.prototype,
  'getLibraryMoviesByTmdbId',
  async function (this: RadarrAPI, tmdbId: number) {
    return (radarrMovies[portOf(this)] ?? []).filter(
      (movie) => movie.tmdbId === tmdbId
    );
  }
);
stub(
  RadarrAPI.prototype,
  'getMovie',
  async function (this: RadarrAPI, { id }: { id: number }) {
    const movie = radarrMovies[portOf(this)]?.find((m) => m.id === id);
    if (!movie) {
      throw new Error('404');
    }
    return movie;
  }
);
stub(PlexAPI.prototype, 'getLibraries', async () => []);
stub(PlexAPI.prototype, 'getLibraryContents', async () => ({
  totalSize: plexItems.length,
  items: plexItems,
}));
stub(PlexAPI.prototype, 'getMetadata', async (key: string) => {
  if (!plexKeys.includes(key)) {
    throw Object.assign(new Error('404'), { response: { status: 404 } });
  }
  return { ratingKey: key, Media: [{ width: 1920 }] } as PlexMetadata;
});

mock.method(MediaRequest, 'sendNotification', async () => undefined);

setupTestDb();

const radarrMovie = (overrides: Partial<RadarrMovie> = {}) =>
  ({
    tmdbId: TMDB_ID,
    id: 1,
    title: 'Avatar',
    titleSlug: 'avatar',
    monitored: true,
    hasFile: true,
    ...overrides,
  }) as RadarrMovie;

const plexItem = (ratingKey: string, ...files: string[]) =>
  ({
    ratingKey,
    title: 'Avatar',
    type: 'movie',
    guid: 'plex://movie/1',
    Guid: [{ id: `tmdb://${TMDB_ID}` }],
    addedAt: 1700000000,
    updatedAt: 1700000000,
    Media: files.map((file) => ({
      videoResolution: '1080',
      Part: [{ file }],
    })),
  }) as unknown as PlexLibraryItem;

const setLibrary = (name: string) => {
  getSettings().plex.libraries = [
    { id: '1', name, enabled: true, type: 'movie' },
  ];
};

const getMovie = () =>
  getRepository(Media).findOneOrFail({ where: { tmdbId: TMDB_ID } });

const saveMovie = (init: Partial<Media>) =>
  getRepository(Media).save(
    new Media({ tmdbId: TMDB_ID, mediaType: MediaType.MOVIE, ...init })
  );

describe('3D movies', () => {
  beforeEach(async () => {
    radarrMovies = {};
    plexItems = [];
    plexKeys = [];

    const settings = getSettings();
    settings.main.mediaServerType = MediaServerType.PLEX;
    settings.sonarr = [];
    settings.radarr = [STANDARD, SERVER_3D].map((id) => ({
      id,
      name: id === SERVER_3D ? 'Radarr3D' : 'Radarr',
      hostname: 'localhost',
      port: ports[id as keyof typeof ports],
      apiKey: 'test-key',
      baseUrl: '',
      useSsl: false,
      activeProfileId: 1,
      activeDirectory: id === SERVER_3D ? 'D:\\Films\\Stereo' : 'D:\\Films\\2D',
      is4k: false,
      // Left out on the standard server, as on one saved before 3D support
      ...(id === SERVER_3D && { is3d: true }),
      minimumAvailability: 'released',
      tags: [],
      isDefault: true,
      syncEnabled: true,
      preventSearch: false,
      externalUrl: '',
    })) as unknown as RadarrSettings[];

    await getRepository(User).update(1, { plexToken: 'token' });
  });

  describe('Radarr scan', () => {
    it('marks only the 3D copy as available', async () => {
      radarrMovies[ports[SERVER_3D]] = [radarrMovie({ id: 42 })];

      await runWithMockTimers(() => radarrScanner.run());

      const media = await getMovie();
      assert.strictEqual(media.status3d, MediaStatus.AVAILABLE);
      assert.strictEqual(media.status, MediaStatus.UNKNOWN);
      assert.strictEqual(media.status4k, MediaStatus.UNKNOWN);
      assert.strictEqual(media.serviceId3d, SERVER_3D);
      assert.strictEqual(media.externalServiceId3d, 42);
      assert.ok(!media.serviceId && media.serviceId !== 0);
      assert.match(media.serviceUrl3d ?? '', /:7879\/movie\/avatar$/);
    });

    it('tracks a 2D copy and a pending 3D copy side by side', async () => {
      radarrMovies[ports[STANDARD]] = [radarrMovie()];
      radarrMovies[ports[SERVER_3D]] = [radarrMovie({ hasFile: false })];

      await runWithMockTimers(() => radarrScanner.run());

      const media = await getMovie();
      assert.strictEqual(media.status, MediaStatus.AVAILABLE);
      assert.strictEqual(media.status3d, MediaStatus.PROCESSING);
    });

    it('declines only the 3D request once the movie leaves the 3D server', async () => {
      const media = await saveMovie({
        status: MediaStatus.PROCESSING,
        status3d: MediaStatus.PROCESSING,
      });
      const requestedBy = await getRepository(User).findOneOrFail({
        where: { id: 1 },
      });
      const servers = getSettings().radarr;
      getSettings().radarr = [];
      const [request2d, request3d] = await getRepository(MediaRequest).save(
        [false, true].map(
          (is3d) =>
            new MediaRequest({
              type: MediaType.MOVIE,
              status: MediaRequestStatus.APPROVED,
              media,
              requestedBy,
              is4k: false,
              is3d,
            })
        )
      );
      getSettings().radarr = servers;
      radarrMovies[ports[STANDARD]] = [radarrMovie({ hasFile: false })];
      radarrMovies[ports[SERVER_3D]] = [radarrMovie({ id: 9, tmdbId: 9 })];

      await runWithMockTimers(() => radarrScanner.run());

      const statusOf = async ({ id }: MediaRequest) =>
        (await getRepository(MediaRequest).findOneByOrFail({ id })).status;
      const updated = await getMovie();
      assert.strictEqual(updated.status, MediaStatus.PROCESSING);
      assert.strictEqual(updated.status3d, MediaStatus.UNKNOWN);
      assert.strictEqual(
        await statusOf(request2d),
        MediaRequestStatus.APPROVED
      );
      assert.strictEqual(
        await statusOf(request3d),
        MediaRequestStatus.DECLINED
      );
    });
  });

  describe('Plex scan', () => {
    it('recognizes 3D by the library name', async () => {
      setLibrary('3D Movies');
      plexItems = [plexItem('100', '/data/Avatar.mkv')];

      await runWithMockTimers(() => plexFullScanner.run());

      const media = await getMovie();
      assert.strictEqual(media.status3d, MediaStatus.AVAILABLE);
      assert.strictEqual(media.ratingKey3d, '100');
      assert.strictEqual(media.status, MediaStatus.UNKNOWN);
      assert.deepStrictEqual(media.getPlexRatingKeys(), []);
    });

    it('recognizes 3D by the root folder of the 3D server', async () => {
      setLibrary('Movies');
      plexItems = [plexItem('100', 'd:\\films\\stereo\\Avatar\\Avatar.mkv')];

      await runWithMockTimers(() => plexFullScanner.run());

      const media = await getMovie();
      assert.strictEqual(media.status3d, MediaStatus.AVAILABLE);
      assert.strictEqual(media.status, MediaStatus.UNKNOWN);
    });

    it('does not take a 2D movie with 3D in its name for a 3D one', async () => {
      setLibrary('Movies');
      plexItems = [
        plexItem('100', 'D:\\Films\\2D\\Step Up 3D\\Step Up 3D.mkv'),
      ];

      await runWithMockTimers(() => plexFullScanner.run());

      const media = await getMovie();
      assert.strictEqual(media.status, MediaStatus.AVAILABLE);
      assert.strictEqual(media.status3d, MediaStatus.UNKNOWN);
    });

    describe('with the 3D folder inside the 2D one on a network share', () => {
      beforeEach(() => {
        const [standard, server3d] = getSettings().radarr;
        standard.activeDirectory = '\\\\Nas\\Movies';
        server3d.activeDirectory = '\\\\Nas\\Movies\\3D';
        setLibrary('Movies');
      });

      for (const [file, is3d] of [
        ['\\\\Nas\\Movies\\3D\\Avatar (2009)\\Avatar.mkv', true],
        ['\\\\NAS\\movies\\3D\\Avatar.mkv', true],
        // The same share as a mapped drive or a mount
        ['M:\\3D\\Avatar (2009)\\Avatar.mkv', true],
        ['/mnt/nas/Movies/3D/Avatar (2009)/Avatar.mkv', true],
        ['\\\\Nas\\Movies\\Avatar (2009)\\Avatar.mkv', false],
        ['\\\\Nas\\Movies\\Step Up 3D (2010)\\Step Up 3D.mkv', false],
      ] as const) {
        it(`takes ${file} for ${is3d ? '3D' : '2D'}`, async () => {
          plexItems = [plexItem('100', file)];

          await runWithMockTimers(() => plexFullScanner.run());

          const media = await getMovie();
          const [found, other] = is3d
            ? [media.status3d, media.status]
            : [media.status, media.status3d];
          assert.strictEqual(found, MediaStatus.AVAILABLE);
          assert.strictEqual(other, MediaStatus.UNKNOWN);
        });
      }
    });

    it('handles a 2D and a 3D file merged into one Plex item', async () => {
      setLibrary('Movies');
      plexItems = [
        plexItem(
          '100',
          'D:\\Films\\2D\\Avatar\\Avatar.mkv',
          'D:\\Films\\Stereo\\Avatar\\Avatar.mkv'
        ),
      ];

      await runWithMockTimers(() => plexFullScanner.run());

      const media = await getMovie();
      assert.strictEqual(media.status, MediaStatus.AVAILABLE);
      assert.strictEqual(media.status3d, MediaStatus.AVAILABLE);
      assert.strictEqual(media.ratingKey, '100');
      assert.strictEqual(media.ratingKey3d, '100');
    });
  });

  it('corrects a 3D copy that was recorded as 2D before 3D was set up', async () => {
    setLibrary('3D Movies');
    await saveMovie({
      status: MediaStatus.AVAILABLE,
      ratingKey: '100',
      plexRatingKeys: ['100'],
      serviceId: SERVER_3D,
      externalServiceId: 42,
      externalServiceSlug: 'avatar',
    });
    radarrMovies[ports[SERVER_3D]] = [radarrMovie({ id: 42 })];
    plexItems = [plexItem('100', '/data/Avatar.mkv')];
    plexKeys = ['100'];

    await runWithMockTimers(() => radarrScanner.run());
    await runWithMockTimers(() => plexFullScanner.run());
    await availabilitySync.run();

    const media = await getMovie();
    assert.strictEqual(media.status3d, MediaStatus.AVAILABLE);
    // Requestable again
    assert.strictEqual(media.status, MediaStatus.DELETED);
    assert.strictEqual(media.ratingKey, null);
  });

  describe('availability sync', () => {
    it('keeps the 3D copy while Plex or the 3D server has it', async () => {
      await saveMovie({
        status3d: MediaStatus.AVAILABLE,
        ratingKey3d: '100',
        serviceId3d: SERVER_3D,
        externalServiceId3d: 42,
      });

      plexKeys = ['100'];
      await availabilitySync.run();
      assert.strictEqual((await getMovie()).status3d, MediaStatus.AVAILABLE);

      plexKeys = [];
      radarrMovies[ports[SERVER_3D]] = [radarrMovie({ id: 42 })];
      await availabilitySync.run();
      assert.strictEqual((await getMovie()).status3d, MediaStatus.AVAILABLE);
    });

    it('marks only the 3D copy as deleted when it is gone', async () => {
      await saveMovie({
        status: MediaStatus.AVAILABLE,
        ratingKey: '50',
        plexRatingKeys: ['50'],
        status3d: MediaStatus.AVAILABLE,
        ratingKey3d: '100',
        serviceId3d: SERVER_3D,
        externalServiceId3d: 42,
      });
      plexKeys = ['50'];

      await availabilitySync.run();

      const media = await getMovie();
      assert.strictEqual(media.status, MediaStatus.AVAILABLE);
      assert.strictEqual(media.status3d, MediaStatus.DELETED);
      assert.strictEqual(media.ratingKey3d, null);
      assert.strictEqual(media.serviceId3d, null);
    });
  });
});
