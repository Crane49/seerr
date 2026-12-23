import {
  MediaRequestStatus,
  MediaStatus,
  MediaType,
} from '@server/constants/media';
import Media from '@server/entity/Media';
import { MediaRequest } from '@server/entity/MediaRequest';
import Season from '@server/entity/Season';
import SeasonRequest from '@server/entity/SeasonRequest';
import logger from '@server/logger';
import type { MediaVersion } from '@server/utils/mediaVersion';
import { versionKey } from '@server/utils/mediaVersion';
import { withNestedTransaction } from '@server/utils/nestedTransaction';
import type {
  EntityManager,
  EntitySubscriberInterface,
  UpdateEvent,
} from 'typeorm';
import { EventSubscriber, In } from 'typeorm';

@EventSubscriber()
export class MediaSubscriber implements EntitySubscriberInterface<Media> {
  private async completePendingRequests(
    manager: EntityManager,
    event: Media,
    version: MediaVersion
  ) {
    const requestRepository = manager.getRepository(MediaRequest);

    const requests = await requestRepository.find({
      where: {
        media: { id: event.id },
        status: MediaRequestStatus.PENDING,
        is4k: version === '4k',
        is3d: version === '3d',
      },
    });

    // Not APPROVED, as that would send it to *arr
    for (const request of requests) {
      request.status = MediaRequestStatus.COMPLETED;
      request.seasons.forEach((season) => {
        season.status = MediaRequestStatus.COMPLETED;
      });
      await requestRepository.save(request);
    }
  }

  private async updateRelatedMediaRequest(
    manager: EntityManager,
    event: Media,
    databaseEvent: Media,
    version: MediaVersion
  ) {
    const requestRepository = manager.getRepository(MediaRequest);
    const seasonRequestRepository = manager.getRepository(SeasonRequest);

    const relatedRequests = await requestRepository.find({
      relations: {
        media: true,
      },
      where: {
        media: { id: event.id },
        status: In([MediaRequestStatus.APPROVED, MediaRequestStatus.FAILED]),
        is4k: version === '4k',
        is3d: version === '3d',
      },
    });

    // Check the media entity status and if available
    // or deleted, set the related request to completed
    if (relatedRequests.length > 0) {
      const completedRequests: MediaRequest[] = [];

      for (const request of relatedRequests) {
        let shouldComplete = false;

        if (
          (event[versionKey('status', request)] === MediaStatus.AVAILABLE ||
            event[versionKey('status', request)] === MediaStatus.DELETED) &&
          event.mediaType === MediaType.MOVIE
        ) {
          shouldComplete = true;
        } else if (event.mediaType === 'tv') {
          const allSeasonResults: boolean[] = [];

          // Sequential on purpose as these saves share the transaction's connection
          for (const requestSeason of request.seasons) {
            const matchingSeason = event.seasons.find(
              (mediaSeason) =>
                mediaSeason.seasonNumber === requestSeason.seasonNumber
            );
            const matchingOldSeason = databaseEvent.seasons.find(
              (oldSeason) =>
                oldSeason.seasonNumber === requestSeason.seasonNumber
            );

            if (!matchingSeason) {
              allSeasonResults.push(false);
              continue;
            }

            const currentSeasonStatus =
              matchingSeason[request.is4k ? 'status4k' : 'status'];
            const previousSeasonStatus =
              matchingOldSeason?.[request.is4k ? 'status4k' : 'status'];

            const hasStatusChanged =
              currentSeasonStatus !== previousSeasonStatus;

            const shouldUpdate =
              (hasStatusChanged ||
                requestSeason.status === MediaRequestStatus.COMPLETED) &&
              (currentSeasonStatus === MediaStatus.AVAILABLE ||
                currentSeasonStatus === MediaStatus.DELETED);

            if (shouldUpdate) {
              requestSeason.status = MediaRequestStatus.COMPLETED;
              await seasonRequestRepository.save(requestSeason);

              allSeasonResults.push(true);
              continue;
            }

            allSeasonResults.push(false);
          }

          const allSeasonsReady = allSeasonResults.every((result) => result);
          shouldComplete = allSeasonsReady;
        }

        if (shouldComplete) {
          request.status = MediaRequestStatus.COMPLETED;
          completedRequests.push(request);
        }
      }

      // A batched save would run each afterUpdate concurrently on this connection
      for (const request of completedRequests) {
        await requestRepository.save(request);
      }
    }
  }

  public async beforeUpdate(event: UpdateEvent<Media>): Promise<void> {
    if (!event.entity || !event.databaseEntity) {
      return;
    }

    // Manually load related seasons into databaseEntity
    // for seasonStatusCheck in afterUpdate
    const seasons = await event.manager
      .getRepository(Season)
      .createQueryBuilder('season')
      .leftJoin('season.media', 'media')
      .where('media.id = :id', { id: event.databaseEntity.id })
      .getMany();

    event.databaseEntity.seasons = seasons;
  }

  public async afterUpdate(event: UpdateEvent<Media>): Promise<void> {
    if (!event.entity || !event.databaseEntity) {
      return;
    }

    const versions: MediaVersion[] = ['', '4k', '3d'];

    // After the update so request subscribers read the media as available
    for (const version of versions) {
      try {
        if (
          event.entity[`status${version}`] === MediaStatus.AVAILABLE &&
          event.databaseEntity[`status${version}`] === MediaStatus.PENDING
        ) {
          await withNestedTransaction(event.manager, async (manager) => {
            await this.completePendingRequests(
              manager,
              event.entity as Media,
              version
            );
          });
        }
      } catch (e) {
        logger.error(
          'Error while completing pending requests in afterUpdate subscriber',
          {
            label: 'Media',
            mediaId: event.entity.id,
            version: version || 'standard',
            errorMessage: e instanceof Error ? e.message : String(e),
          }
        );
      }
    }

    const validStatuses = [
      MediaStatus.PARTIALLY_AVAILABLE,
      MediaStatus.AVAILABLE,
      MediaStatus.DELETED,
    ];

    // Seasons have no 3D status
    const seasonStatusCheck = (version: MediaVersion) =>
      version !== '3d' &&
      event.entity?.seasons?.some((season: Season, index: number) => {
        const previousSeason = event.databaseEntity.seasons[index];

        return (
          season[`status${version}`] !== previousSeason?.[`status${version}`]
        );
      });

    for (const version of versions) {
      const status = event.entity[`status${version}`];

      try {
        if (
          (status !== event.databaseEntity[`status${version}`] ||
            (event.entity.mediaType === MediaType.TV &&
              seasonStatusCheck(version))) &&
          validStatuses.includes(status)
        ) {
          await withNestedTransaction(event.manager, async (manager) => {
            await this.updateRelatedMediaRequest(
              manager,
              event.entity as Media,
              event.databaseEntity as Media,
              version
            );
          });
        }
      } catch (e) {
        logger.error(
          'Error while updating related requests in afterUpdate subscriber',
          {
            label: 'Media',
            mediaId: event.entity.id,
            version: version || 'standard',
            errorMessage: e instanceof Error ? e.message : String(e),
          }
        );
      }
    }
  }

  public listenTo(): typeof Media {
    return Media;
  }
}
