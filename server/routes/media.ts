import type {
  ReplaceFileResult,
  SearchMissingResult,
} from '@server/api/servarr/base';
import RadarrAPI, { type RadarrMovie } from '@server/api/servarr/radarr';
import SonarrAPI from '@server/api/servarr/sonarr';
import TautulliAPI from '@server/api/tautulli';
import TheMovieDb from '@server/api/themoviedb';
import {
  MediaRequestStatus,
  MediaStatus,
  MediaType,
} from '@server/constants/media';
import { UserType } from '@server/constants/user';
import { getRepository } from '@server/datasource';
import Media from '@server/entity/Media';
import { MediaRequest } from '@server/entity/MediaRequest';
import Season from '@server/entity/Season';
import { User } from '@server/entity/User';
import type {
  MediaFile,
  MediaFilesResponse,
  MediaReplacementsResponse,
  MediaResultsResponse,
  MediaWatchDataResponse,
  ReplaceMediaFileResponse,
  SearchMediaResponse,
} from '@server/interfaces/api/mediaInterfaces';
import type { ReplacementDetails } from '@server/lib/mediaReplacements';
import {
  listReplacements,
  recordReplacement,
  replacementDetailsSchema,
} from '@server/lib/mediaReplacements';
import { Permission } from '@server/lib/permissions';
import type { RadarrSettings, SonarrSettings } from '@server/lib/settings';
import { getSettings } from '@server/lib/settings';
import logger from '@server/logger';
import { isAuthenticated } from '@server/middleware/auth';
import type { VersionFlags } from '@server/utils/mediaVersion';
import {
  getVersion,
  getVersionPrefix,
  isSameVersion,
  versionKey,
} from '@server/utils/mediaVersion';
import { Router } from 'express';
import type { FindOneOptions } from 'typeorm';
import { EntityNotFoundError, In, IsNull, Not } from 'typeorm';

const mediaRoutes = Router();

/** Reads the version a request is about from its query or body. */
const parseVersion = (params: {
  is4k?: unknown;
  is3d?: unknown;
}): VersionFlags => ({
  is4k: String(params.is4k) === 'true',
  is3d: String(params.is3d) === 'true',
});

const findServiceSettings = (
  media: Media,
  version: VersionFlags
): RadarrSettings | SonarrSettings | undefined => {
  const settings = getSettings();
  const servers: (RadarrSettings | SonarrSettings)[] =
    media.mediaType === MediaType.MOVIE ? settings.radarr : settings.sonarr;
  const defaultServer = servers.find(
    (server) => server.isDefault && isSameVersion(server, version)
  );
  const specificServiceId = media[versionKey('serviceId', version)];

  if (
    specificServiceId != null &&
    specificServiceId >= 0 &&
    defaultServer?.id !== specificServiceId
  ) {
    return servers.find((server) => server.id === specificServiceId);
  }

  return defaultServer;
};

const findTvdbId = async (media: Media): Promise<number> => {
  const tmdb = new TheMovieDb();
  const series = await tmdb.getTvShow({ tvId: media.tmdbId });
  const tvdbId = series.external_ids.tvdb_id ?? media.tvdbId;

  if (!tvdbId) {
    throw new Error('TVDB ID not found');
  }

  return tvdbId;
};

interface ReplaceableFiles {
  files: MediaFile[];
  /** The movie or series in Radarr/Sonarr, if it is there. */
  externalServiceId?: number;
  tvdbId?: number;
  replace: (fileId: number) => Promise<ReplaceFileResult>;
}

const getReplaceableFiles = async (
  media: Media,
  serviceSettings: RadarrSettings | SonarrSettings
): Promise<ReplaceableFiles> => {
  if (media.mediaType === MediaType.MOVIE) {
    const radarr = new RadarrAPI({
      apiKey: serviceSettings.apiKey,
      url: RadarrAPI.buildUrl(serviceSettings, '/api/v3'),
    });
    const movie = (await radarr.getLibraryMoviesByTmdbId(media.tmdbId)).find(
      (m) => m.tmdbId === media.tmdbId
    );
    const file = movie?.movieFile;

    return {
      files: file
        ? [
            {
              id: file.id,
              name: file.relativePath ?? movie.title,
              size: file.size,
              quality: file.quality?.quality?.name,
            },
          ]
        : [],
      externalServiceId: movie?.id,
      tvdbId: media.tvdbId,
      replace: (fileId) =>
        radarr.replaceMovieFile((movie as RadarrMovie).id, fileId),
    };
  }

  const sonarr = new SonarrAPI({
    apiKey: serviceSettings.apiKey,
    url: SonarrAPI.buildUrl(serviceSettings, '/api/v3'),
  });
  const tvdbId = await findTvdbId(media);
  const seriesId = (await sonarr.getLibrarySeriesByTvdbId(tvdbId)).find(
    (s) => s.tvdbId === tvdbId
  )?.id;

  if (!seriesId) {
    return {
      files: [],
      replace: () => Promise.reject(new Error('Series not found in Sonarr')),
    };
  }

  const [episodeFiles, episodes] = await Promise.all([
    sonarr.getEpisodeFiles(seriesId),
    sonarr.getEpisodes(seriesId),
  ]);
  const episodesInFile = (fileId: number) =>
    episodes
      .filter((episode) => episode.episodeFileId === fileId)
      .sort((a, b) => a.episodeNumber - b.episodeNumber);

  return {
    files: episodeFiles
      .map((file) => ({
        id: file.id,
        name: file.relativePath ?? '',
        size: file.size,
        quality: file.quality?.quality?.name,
        seasonNumber: file.seasonNumber,
        episodes: episodesInFile(file.id).map(({ episodeNumber, title }) => ({
          episodeNumber,
          title,
        })),
      }))
      // Without an episode there would be nothing to search for afterwards
      .filter((file) => file.episodes.length > 0)
      .sort(
        (a, b) =>
          a.seasonNumber - b.seasonNumber ||
          a.episodes[0].episodeNumber - b.episodes[0].episodeNumber
      ),
    externalServiceId: seriesId,
    tvdbId,
    replace: (fileId) =>
      sonarr.replaceEpisodeFile(
        seriesId,
        fileId,
        episodesInFile(fileId).map((episode) => episode.id)
      ),
  };
};

/** Returns undefined if the title is not in Radarr/Sonarr. */
const searchMissing = async (
  media: Media,
  serviceSettings: RadarrSettings | SonarrSettings
): Promise<SearchMissingResult | undefined> => {
  if (media.mediaType === MediaType.MOVIE) {
    const radarr = new RadarrAPI({
      apiKey: serviceSettings.apiKey,
      url: RadarrAPI.buildUrl(serviceSettings, '/api/v3'),
    });
    const movie = (await radarr.getLibraryMoviesByTmdbId(media.tmdbId)).find(
      (m) => m.tmdbId === media.tmdbId
    );

    return movie && radarr.searchMissingMovie(movie);
  }

  const sonarr = new SonarrAPI({
    apiKey: serviceSettings.apiKey,
    url: SonarrAPI.buildUrl(serviceSettings, '/api/v3'),
  });
  const tvdbId = await findTvdbId(media);
  const series = (await sonarr.getLibrarySeriesByTvdbId(tvdbId)).find(
    (s) => s.tvdbId === tvdbId
  );

  return series?.id
    ? sonarr.searchMissingEpisodes(series.id, series.monitored)
    : undefined;
};

mediaRoutes.get('/', async (req, res, next) => {
  const mediaRepository = getRepository(Media);

  const pageSize = req.query.take ? Number(req.query.take) : 20;
  const skip = req.query.skip ? Number(req.query.skip) : 0;

  let statusFilter = undefined;

  switch (req.query.filter) {
    case 'available':
      statusFilter = MediaStatus.AVAILABLE;
      break;
    case 'partial':
      statusFilter = MediaStatus.PARTIALLY_AVAILABLE;
      break;
    case 'allavailable':
      statusFilter = In([
        MediaStatus.AVAILABLE,
        MediaStatus.PARTIALLY_AVAILABLE,
      ]);
      break;
    case 'processing':
      statusFilter = MediaStatus.PROCESSING;
      break;
    case 'pending':
      statusFilter = MediaStatus.PENDING;
      break;
  }

  let sortFilter: FindOneOptions<Media>['order'] = {
    id: 'DESC',
  };

  switch (req.query.sort) {
    case 'modified':
      sortFilter = {
        updatedAt: 'DESC',
      };
      break;
    case 'mediaAdded':
      sortFilter = {
        mediaAddedAt: 'DESC',
      };
  }

  let whereClause: FindOneOptions<Media>['where'];
  if (statusFilter || req.query.sort === 'mediaAdded') {
    whereClause = {};
    if (statusFilter) whereClause.status = statusFilter;
    if (req.query.sort === 'mediaAdded')
      whereClause.mediaAddedAt = Not(IsNull());
  }

  try {
    const [media, mediaCount] = await mediaRepository.findAndCount({
      order: sortFilter,
      where: whereClause,
      take: pageSize,
      skip,
    });
    return res.status(200).json({
      pageInfo: {
        pages: Math.ceil(mediaCount / pageSize),
        pageSize,
        results: mediaCount,
        page: Math.ceil(skip / pageSize) + 1,
      },
      results: media,
    } as MediaResultsResponse);
  } catch (e) {
    next({ status: 500, message: e.message });
  }
});

mediaRoutes.get<never, MediaReplacementsResponse>(
  '/replacements',
  isAuthenticated(Permission.MANAGE_REQUESTS),
  async (req, res, next) => {
    const afterId = Number(req.query.afterId ?? 0);

    if (!Number.isSafeInteger(afterId) || afterId < 0) {
      return next({ status: 400, message: 'Invalid afterId' });
    }

    try {
      return res.status(200).json(await listReplacements(afterId));
    } catch (e) {
      logger.error('Something went wrong retrieving replacements', {
        label: 'Media',
        errorMessage: e.message,
      });
      next({ status: 500, message: 'Failed to retrieve replacements' });
    }
  }
);

mediaRoutes.get<{ id: string }, MediaFilesResponse>(
  '/:id/files',
  isAuthenticated(Permission.MANAGE_REQUESTS),
  async (req, res, next) => {
    try {
      const media = await getRepository(Media).findOneOrFail({
        where: { id: Number(req.params.id) },
      });
      const serviceSettings = findServiceSettings(
        media,
        parseVersion(req.query)
      );

      if (!serviceSettings) {
        return next({ status: 409, message: 'No server configured.' });
      }

      const { files } = await getReplaceableFiles(media, serviceSettings);

      return res.status(200).json({ files });
    } catch (e) {
      if (e instanceof EntityNotFoundError) {
        return next({ status: 404, message: 'Media not found' });
      }
      logger.error('Something went wrong retrieving media files', {
        label: 'Media',
        mediaId: req.params.id,
        errorMessage: e.message,
      });
      next({ status: 500, message: 'Failed to retrieve media files' });
    }
  }
);

// Must stay above /:id/:status, which would otherwise match this path
mediaRoutes.post<
  { id: string },
  ReplaceMediaFileResponse,
  { fileId: number; is4k?: boolean; is3d?: boolean } & ReplacementDetails
>(
  '/:id/replace',
  isAuthenticated(Permission.MANAGE_REQUESTS),
  async (req, res, next) => {
    const startedAt = new Date();
    const details = replacementDetailsSchema.safeParse(req.body);

    if (!details.success) {
      return next({ status: 400, message: 'Invalid reason' });
    }

    try {
      const mediaRepository = getRepository(Media);
      const media = await mediaRepository.findOneOrFail({
        where: { id: Number(req.params.id) },
      });
      const version = parseVersion(req.body);
      const serviceSettings = findServiceSettings(media, version);

      if (!serviceSettings) {
        return next({ status: 409, message: 'No server configured.' });
      }

      const { files, externalServiceId, tvdbId, replace } =
        await getReplaceableFiles(media, serviceSettings);
      const file = files.find(({ id }) => id === req.body.fileId);

      // Also stops a file belonging to another title from being deleted
      if (!file || externalServiceId === undefined) {
        return next({ status: 404, message: 'File not found' });
      }

      const { downloadId, ...result } = await replace(file.id);

      logger.info('Replacing media file', {
        label: 'Media',
        mediaId: media.id,
        userId: req.user?.id,
        file: file.name,
        ...result,
      });

      const user = req.user as User;
      await recordReplacement(media.id, {
        ...details.data,
        ...result,
        is4k: !!version.is4k,
        is3d: !!version.is3d,
        startedAt,
        mediaType: media.mediaType,
        tmdbId: media.tmdbId,
        tvdbId: tvdbId ?? null,
        serviceId: serviceSettings.id,
        externalServiceId,
        seasonNumber: file.seasonNumber ?? null,
        episodeNumbers:
          file.episodes?.map(({ episodeNumber }) => episodeNumber) ?? [],
        downloadId,
        startedById: user.id,
        startedByName: user.displayName,
        viaApiKey: !!req.viaApiKey,
      });

      // The scanners never downgrade an available title, so it is done here.
      // They will mark it as available again once the new file is imported.
      const downgrade = (status: MediaStatus, hasOtherFiles: boolean) =>
        status === MediaStatus.AVAILABLE ||
        status === MediaStatus.PARTIALLY_AVAILABLE
          ? hasOtherFiles
            ? MediaStatus.PARTIALLY_AVAILABLE
            : MediaStatus.PROCESSING
          : status;
      const statusKey = versionKey('status', version);
      // Seasons have no 3D status
      const seasonStatusKey = version.is4k ? 'status4k' : 'status';
      const otherFiles = files.filter(({ id }) => id !== file.id);
      const season = media.seasons?.find(
        ({ seasonNumber }) => seasonNumber === file.seasonNumber
      );

      if (season) {
        season[seasonStatusKey] = downgrade(
          season[seasonStatusKey],
          otherFiles.some(
            ({ seasonNumber }) => seasonNumber === file.seasonNumber
          )
        );
      }
      // Specials don't count towards the availability of a series
      if (file.seasonNumber !== 0) {
        media[statusKey] = downgrade(media[statusKey], otherFiles.length > 0);
      }
      await mediaRepository.save(media);

      return res.status(200).json(result);
    } catch (e) {
      if (e instanceof EntityNotFoundError) {
        return next({ status: 404, message: 'Media not found' });
      }
      logger.error('Something went wrong replacing media file', {
        label: 'Media',
        mediaId: req.params.id,
        errorMessage: e.message,
      });
      next({ status: 500, message: 'Failed to replace media file' });
    }
  }
);

// Must stay above /:id/:status, which would otherwise match this path
mediaRoutes.post<
  { id: string },
  SearchMediaResponse,
  { is4k?: boolean; is3d?: boolean }
>('/:id/search', isAuthenticated(), async (req, res, next) => {
  try {
    const media = await getRepository(Media).findOneOrFail({
      where: { id: Number(req.params.id) },
    });
    const version = parseVersion(req.body);

    if (!req.user?.hasPermission(Permission.MANAGE_REQUESTS)) {
      const ownRequests = await getRepository(MediaRequest).find({
        where: {
          media: { id: media.id },
          requestedBy: { id: req.user?.id },
          status: In([
            MediaRequestStatus.APPROVED,
            MediaRequestStatus.COMPLETED,
          ]),
        },
      });

      if (!ownRequests.some((request) => isSameVersion(request, version))) {
        return next({
          status: 403,
          message: 'You do not have permission to search for this title.',
        });
      }
    }

    const serviceSettings = findServiceSettings(media, version);

    if (!serviceSettings) {
      return next({ status: 409, message: 'No server configured.' });
    }

    const result = await searchMissing(media, serviceSettings);

    if (!result) {
      return next({ status: 404, message: 'Title not found on the server' });
    }

    logger.info('Searching again for requested media', {
      label: 'Media',
      mediaId: media.id,
      userId: req.user?.id,
      version: getVersion(version) || 'standard',
      result,
    });

    return res.status(200).json({ result });
  } catch (e) {
    if (e instanceof EntityNotFoundError) {
      return next({ status: 404, message: 'Media not found' });
    }
    logger.error('Something went wrong searching for media', {
      label: 'Media',
      mediaId: req.params.id,
      errorMessage: e.message,
    });
    next({ status: 500, message: 'Failed to search for media' });
  }
});

mediaRoutes.post<
  {
    id: string;
    status: 'available' | 'partial' | 'processing' | 'pending' | 'unknown';
  },
  Media
>(
  '/:id/:status',
  isAuthenticated(Permission.MANAGE_REQUESTS),
  async (req, res, next) => {
    const mediaRepository = getRepository(Media);
    const seasonRepository = getRepository(Season);

    const media = await mediaRepository.findOne({
      where: { id: Number(req.params.id) },
    });

    if (!media) {
      return next({ status: 404, message: 'Media does not exist.' });
    }

    const version = parseVersion(req.body);
    const { is4k } = version;
    const statusKey = versionKey('status', version);

    if (version.is3d && media.mediaType !== MediaType.MOVIE) {
      return next({ status: 400, message: 'Only movies have a 3D status.' });
    }

    switch (req.params.status) {
      case 'available':
        media[statusKey] = MediaStatus.AVAILABLE;

        if (media.mediaType === MediaType.TV) {
          const expectedSeasons = req.body.seasons ?? [];

          for (const expectedSeason of expectedSeasons) {
            let season = media.seasons.find(
              (s) => s.seasonNumber === expectedSeason?.seasonNumber
            );

            if (!season) {
              // Create the season if it doesn't exist
              season = seasonRepository.create({
                seasonNumber: expectedSeason?.seasonNumber,
              });
              media.seasons.push(season);
            }

            season[is4k ? 'status4k' : 'status'] = MediaStatus.AVAILABLE;
          }
        }
        break;
      case 'partial':
        if (media.mediaType === MediaType.MOVIE) {
          return next({
            status: 400,
            message: 'Only series can be set to be partially available',
          });
        }
        media[statusKey] = MediaStatus.PARTIALLY_AVAILABLE;
        break;
      case 'processing':
        media[statusKey] = MediaStatus.PROCESSING;
        break;
      case 'pending':
        media[statusKey] = MediaStatus.PENDING;
        break;
      case 'unknown':
        media[statusKey] = MediaStatus.UNKNOWN;
    }

    await mediaRepository.save(media);

    return res.status(200).json(media);
  }
);

mediaRoutes.delete(
  '/:id',
  isAuthenticated(Permission.MANAGE_REQUESTS),
  async (req, res, next) => {
    try {
      const mediaRepository = getRepository(Media);

      const media = await mediaRepository.findOneOrFail({
        where: { id: Number(req.params.id) },
      });

      if (media.status === MediaStatus.BLOCKLISTED) {
        media.resetServiceData();
        await mediaRepository.save(media);
      } else {
        await mediaRepository.remove(media);
      }

      return res.status(204).send();
    } catch (e) {
      if (e instanceof EntityNotFoundError) {
        return res.status(204).send();
      }
      logger.error('Something went wrong deleting media', {
        label: 'Media',
        mediaId: req.params.id,
        message: e.message,
      });
      next({ status: 500, message: 'Failed to delete media' });
    }
  }
);

mediaRoutes.delete(
  '/:id/file',
  isAuthenticated(Permission.MANAGE_REQUESTS),
  async (req, res, next) => {
    try {
      const mediaRepository = getRepository(Media);
      const media = await mediaRepository.findOneOrFail({
        where: { id: Number(req.params.id) },
      });

      const version = parseVersion(req.query);
      const isMovie = media.mediaType === MediaType.MOVIE;

      const serviceSettings = findServiceSettings(media, version);

      if (!serviceSettings) {
        const arrName = `${getVersionPrefix(version)}${isMovie ? 'Radarr' : 'Sonarr'}`;
        logger.info(
          `There is no default ${arrName} server configured. Did you set any of your ${arrName} servers as default?`,
          {
            label: 'Media Request',
            mediaId: media.id,
          }
        );
        return next({
          status: 409,
          message: `No ${arrName} server configured to delete media files`,
        });
      }

      let service;
      if (isMovie) {
        service = new RadarrAPI({
          apiKey: serviceSettings?.apiKey,
          url: RadarrAPI.buildUrl(serviceSettings, '/api/v3'),
        });
      } else {
        service = new SonarrAPI({
          apiKey: serviceSettings?.apiKey,
          url: SonarrAPI.buildUrl(serviceSettings, '/api/v3'),
        });
      }

      if (isMovie) {
        await (service as RadarrAPI).removeMovie(media.tmdbId);
      } else {
        await (service as SonarrAPI).removeSeries(await findTvdbId(media));

        for (const season of media.seasons) {
          season[version.is4k ? 'status4k' : 'status'] = MediaStatus.DELETED;
        }
      }

      media[versionKey('status', version)] = MediaStatus.DELETED;
      media.resetServiceData(getVersion(version));
      await mediaRepository.save(media);

      return res.status(204).send();
    } catch (e) {
      if (e instanceof EntityNotFoundError) {
        return next({ status: 404, message: 'Media not found' });
      }
      logger.error('Something went wrong deleting media file', {
        label: 'Media',
        mediaId: req.params.id,
        message: e.message,
      });
      next({ status: 500, message: 'Failed to delete media file' });
    }
  }
);

// Plex Home profiles store the main account's plexId, so they can only be
// matched by their own numeric ID
async function getWatchUsers(
  watchUsers: { user_id: number }[]
): Promise<User[]> {
  if (!watchUsers.length) {
    return [];
  }

  const plexIds = watchUsers.map((u) => u.user_id);

  return getRepository(User).find({
    where: [
      { userType: Not(UserType.PLEX_PROFILE), plexId: In(plexIds) },
      { userType: UserType.PLEX_PROFILE, plexProfileNumericId: In(plexIds) },
    ],
    order: { id: 'ASC' },
  });
}

mediaRoutes.get<{ id: string }, MediaWatchDataResponse>(
  '/:id/watch_data',
  isAuthenticated(Permission.ADMIN),
  async (req, res, next) => {
    const settings = getSettings().tautulli;

    if (!settings.hostname || !settings.port || !settings.apiKey) {
      return next({
        status: 404,
        message: 'Tautulli API not configured.',
      });
    }

    const media = await getRepository(Media).findOne({
      where: { id: Number(req.params.id) },
    });

    if (!media) {
      return next({ status: 404, message: 'Media does not exist.' });
    }

    try {
      const tautulli = new TautulliAPI(settings);

      const response: MediaWatchDataResponse = {};

      if (media.ratingKey) {
        const watchStats = await tautulli.getMediaWatchStats(media.ratingKey);
        const watchUsers = await tautulli.getMediaWatchUsers(media.ratingKey);
        const users = await getWatchUsers(watchUsers);

        const playCount =
          watchStats.find((i) => i.query_days == 0)?.total_plays ?? 0;

        const playCount7Days =
          watchStats.find((i) => i.query_days == 7)?.total_plays ?? 0;

        const playCount30Days =
          watchStats.find((i) => i.query_days == 30)?.total_plays ?? 0;

        response.data = {
          users,
          playCount,
          playCount7Days,
          playCount30Days,
        };
      }

      if (media.ratingKey4k) {
        const watchStats4k = await tautulli.getMediaWatchStats(
          media.ratingKey4k
        );
        const watchUsers4k = await tautulli.getMediaWatchUsers(
          media.ratingKey4k
        );
        const users = await getWatchUsers(watchUsers4k);

        const playCount =
          watchStats4k.find((i) => i.query_days == 0)?.total_plays ?? 0;

        const playCount7Days =
          watchStats4k.find((i) => i.query_days == 7)?.total_plays ?? 0;

        const playCount30Days =
          watchStats4k.find((i) => i.query_days == 30)?.total_plays ?? 0;

        response.data4k = {
          users,
          playCount,
          playCount7Days,
          playCount30Days,
        };
      }

      return res.status(200).json(response);
    } catch (e) {
      logger.error('Something went wrong fetching media watch data', {
        label: 'API',
        errorMessage: e.message,
        mediaId: req.params.id,
      });
      next({ status: 500, message: 'Failed to fetch watch data.' });
    }
  }
);

export default mediaRoutes;
