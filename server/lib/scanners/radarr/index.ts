import type { RadarrMovie } from '@server/api/servarr/radarr';
import RadarrAPI from '@server/api/servarr/radarr';
import { MediaStatus, MediaType } from '@server/constants/media';
import { getRepository } from '@server/datasource';
import Media from '@server/entity/Media';
import type {
  RunnableScanner,
  StatusBase,
} from '@server/lib/scanners/baseScanner';
import BaseScanner from '@server/lib/scanners/baseScanner';
import type { RadarrSettings } from '@server/lib/settings';
import { getSettings } from '@server/lib/settings';
import type { MediaVersion } from '@server/utils/mediaVersion';
import { getVersion } from '@server/utils/mediaVersion';
import { uniqWith } from 'lodash';

type SyncStatus = StatusBase & {
  currentServer: RadarrSettings;
  servers: RadarrSettings[];
};

// What one run learned about the servers holding a version (standard, 4K or 3D)
type VersionScan = {
  scannedTmdbIds: Set<number>;
  // Distinct from the scanned set, which also includes unmonitored titles.
  processingTmdbIds: Set<number>;
  didScan: boolean;
  returnedEmpty: boolean;
};

const VERSIONS: MediaVersion[] = ['', '4k', '3d'];

const VERSION_NAMES: Record<MediaVersion, string> = {
  '': 'standard',
  '4k': '4K',
  '3d': '3D',
};

const newVersionScans = (): Record<MediaVersion, VersionScan> => {
  const scan = (): VersionScan => ({
    scannedTmdbIds: new Set(),
    processingTmdbIds: new Set(),
    didScan: false,
    returnedEmpty: false,
  });

  return { '': scan(), '4k': scan(), '3d': scan() };
};

class RadarrScanner
  extends BaseScanner<RadarrMovie>
  implements RunnableScanner<SyncStatus>
{
  protected declineRequestsOnStatusReset = true;
  private servers: RadarrSettings[];
  private currentServer: RadarrSettings;
  private radarrApi: RadarrAPI;
  private scans = newVersionScans();

  constructor() {
    super('Radarr Scan', { bundleSize: 50 });
  }

  public status(): SyncStatus {
    return {
      running: this.running,
      progress: this.progress,
      total: this.items.length,
      currentServer: this.currentServer,
      servers: this.servers,
    };
  }

  public async run(): Promise<void> {
    const settings = getSettings();
    const sessionId = this.startRun();
    this.scans = newVersionScans();

    try {
      this.servers = uniqWith(settings.radarr, (radarrA, radarrB) => {
        return (
          radarrA.hostname === radarrB.hostname &&
          radarrA.port === radarrB.port &&
          radarrA.baseUrl === radarrB.baseUrl
        );
      });

      for (const server of this.servers) {
        this.currentServer = server;
        if (server.syncEnabled) {
          this.log(
            `Beginning to process Radarr server: ${server.name}`,
            'info'
          );

          this.radarrApi = new RadarrAPI({
            apiKey: server.apiKey,
            url: RadarrAPI.buildUrl(server, '/api/v3'),
          });

          this.items = await this.radarrApi.getMovies();

          const scan = this.scans[this.getServerVersion(server)];
          scan.didScan = true;

          if (this.items.length === 0) {
            scan.returnedEmpty = true;
            this.log(
              `Radarr server ${server.name} returned no movies. Orphan cleanup for this profile type will be skipped.`,
              'warn'
            );
          }

          await this.loop(this.processRadarrMovie.bind(this), { sessionId });
        } else {
          this.log(`Sync not enabled. Skipping Radarr server: ${server.name}`);
        }
      }

      // Only run cleanup if all servers of this profile type have sync enabled.
      // If any server is skipped, we can't distinguish truly orphaned media from
      // media that exists on an unscanned server (e.g. separate instances for
      // anime, regional content, or different languages).
      for (const version of VERSIONS) {
        const scan = this.scans[version];
        const allScanned = this.servers
          .filter((server) => this.getServerVersion(server) === version)
          .every((server) => server.syncEnabled);

        if (!allScanned || scan.returnedEmpty) {
          scan.didScan = false;
        }
      }

      await this.resolveStatusResets((media, version) => {
        const { didScan, processingTmdbIds } = this.scans[version];

        return didScan && !processingTmdbIds.has(media.tmdbId);
      });

      await this.cleanupOrphanedMovies();
      this.log('Radarr scan complete', 'info');
    } catch (e) {
      this.log('Scan interrupted', 'error', { errorMessage: e.message });
    } finally {
      this.endRun(sessionId);
    }
  }

  private getServerVersion(server: RadarrSettings): MediaVersion {
    const version = getVersion(server);

    return version === '4k' && !this.enable4kMovie ? '' : version;
  }

  private async processRadarrMovie(radarrMovie: RadarrMovie): Promise<void> {
    const version = this.getServerVersion(this.currentServer);
    const scan = this.scans[version];
    scan.scannedTmdbIds.add(radarrMovie.tmdbId);

    const processing = !radarrMovie.hasFile && radarrMovie.monitored;
    if (processing) {
      scan.processingTmdbIds.add(radarrMovie.tmdbId);
    }

    try {
      await this.processMovie(radarrMovie.tmdbId, {
        is4k: version === '4k',
        is3d: version === '3d',
        serviceId: this.currentServer.id,
        externalServiceId: radarrMovie.id,
        externalServiceSlug: radarrMovie.titleSlug,
        title: radarrMovie.title,
        processing,
        hasFile: radarrMovie.hasFile,
      });
    } catch (e) {
      this.log('Failed to process Radarr media', 'error', {
        errorMessage: e.message,
        title: radarrMovie.title,
      });
    }
  }

  private async existsInAnyServer(
    tmdbId: number,
    version: MediaVersion
  ): Promise<boolean> {
    const servers = this.servers.filter(
      (server) =>
        server.syncEnabled && this.getServerVersion(server) === version
    );

    for (const server of servers) {
      try {
        const api = new RadarrAPI({
          apiKey: server.apiKey,
          url: RadarrAPI.buildUrl(server, '/api/v3'),
        });
        const movies = await api.getLibraryMoviesByTmdbId(tmdbId);

        if (movies.some((movie) => movie.tmdbId === tmdbId)) {
          return true;
        }
      } catch (e) {
        this.log(
          `Could not confirm movie ${tmdbId} against Radarr server ${server.name}. Skipping cleanup for it.`,
          'warn',
          { errorMessage: e.message }
        );
        return true;
      }
    }

    return false;
  }

  private async cleanupOrphanedMovies(): Promise<void> {
    const mediaRepository = getRepository(Media);

    for (const version of VERSIONS) {
      const statusField = `status${version}` as const;
      const { didScan, scannedTmdbIds } = this.scans[version];

      if (!didScan) {
        // Only worth a mention for versions that are in use
        if (
          version === '' ||
          (version === '4k' ? this.enable4kMovie : this.enable3dMovie)
        ) {
          this.log(
            `Skipping orphaned ${VERSION_NAMES[version]} movie cleanup: no ${VERSION_NAMES[version]} Radarr servers were scanned.`,
            'info'
          );
        }
        continue;
      }

      const processingMovies = await mediaRepository.find({
        where: {
          mediaType: MediaType.MOVIE,
          [statusField]: MediaStatus.PROCESSING,
        },
        relations: { requests: true },
      });

      for (const media of processingMovies) {
        if (scannedTmdbIds.has(media.tmdbId)) {
          continue;
        }

        if (await this.existsInAnyServer(media.tmdbId, version)) {
          continue;
        }

        media[statusField] = MediaStatus.UNKNOWN;
        await mediaRepository.save(media);
        await this.declineOrphanedRequests(media, version);
        this.log(
          `Movie ${media.tmdbId} not found in any ${VERSION_NAMES[version]} Radarr server. Status reset to UNKNOWN.`,
          'info'
        );
      }
    }
  }
}

export const radarrScanner = new RadarrScanner();
