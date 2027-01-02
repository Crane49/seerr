import ExternalAPI from '@server/api/externalapi';
import type { AvailableCacheIds } from '@server/lib/cache';
import cacheManager from '@server/lib/cache';
import { getSettings, type DVRSettings } from '@server/lib/settings';
import logger from '@server/logger';

export interface SystemStatus {
  version: string;
  buildTime: Date;
  isDebug: boolean;
  isProduction: boolean;
  isAdmin: boolean;
  isUserInteractive: boolean;
  startupPath: string;
  appData: string;
  osName: string;
  osVersion: string;
  isNetCore: boolean;
  isMono: boolean;
  isLinux: boolean;
  isOsx: boolean;
  isWindows: boolean;
  isDocker: boolean;
  mode: string;
  branch: string;
  authentication: string;
  sqliteVersion: string;
  migrationVersion: number;
  urlBase: string;
  runtimeVersion: string;
  runtimeName: string;
  startTime: Date;
  packageUpdateMechanism: string;
}

export interface RootFolder {
  id: number;
  path: string;
  freeSpace: number;
  totalSpace: number;
  unmappedFolders: {
    name: string;
    path: string;
  }[];
}

export interface QualityProfile {
  id: number;
  name: string;
}

interface QueueItem {
  size: number;
  title: string;
  sizeleft: number;
  timeleft: string;
  estimatedCompletionTime: string;
  status: string;
  trackedDownloadStatus: string;
  trackedDownloadState: string;
  downloadId: string;
  protocol: string;
  downloadClient: string;
  indexer: string;
  id: number;
}

export interface Tag {
  id: number;
  label: string;
}

export interface HistoryItem {
  id: number;
  date: string;
  eventType: string;
  downloadId?: string;
  data?: Record<string, string | undefined>;
}

export interface ReplaceFileResult {
  /** The download the file came from, or null if it was not in the history. */
  downloadId: string | null;
  /** The release was marked as failed, so it will not be grabbed again. */
  releaseBlocked: boolean;
  searchStarted: boolean;
}

/**
 * Whether a search was started, or why Radarr/Sonarr would find nothing:
 * the title is not released yet, or nothing that is monitored is missing.
 */
export type SearchMissingResult = 'started' | 'unreleased' | 'nothing_missing';

interface QueueResponse<QueueItemAppendT> {
  page: number;
  pageSize: number;
  sortKey: string;
  sortDirection: string;
  totalRecords: number;
  records: (QueueItem & QueueItemAppendT)[];
}

class ServarrBase<QueueItemAppendT> extends ExternalAPI {
  static buildUrl(settings: DVRSettings, path?: string): string {
    return `${settings.useSsl ? 'https' : 'http'}://${settings.hostname}:${
      settings.port
    }${settings.baseUrl ?? ''}${path}`;
  }

  protected apiName: string;

  constructor({
    url,
    apiKey,
    cacheName,
    apiName,
  }: {
    url: string;
    apiKey: string;
    cacheName: AvailableCacheIds;
    apiName: string;
  }) {
    const timeout = getSettings().network.apiRequestTimeout;

    super(
      url,
      {
        apikey: apiKey,
      },
      {
        nodeCache: cacheManager.getCache(cacheName).data,
        timeout,
      }
    );

    this.apiName = apiName;
  }

  public getSystemStatus = async (): Promise<SystemStatus> => {
    try {
      const response = await this.axios.get<SystemStatus>('/system/status');

      return response.data;
    } catch (e) {
      throw new Error(
        `[${this.apiName}] Failed to retrieve system status: ${e.message}`,
        { cause: e }
      );
    }
  };

  public getProfiles = async (): Promise<QualityProfile[]> => {
    try {
      const data = await this.getRolling<QualityProfile[]>(
        `/qualityProfile`,
        undefined,
        3600
      );

      return data;
    } catch (e) {
      throw new Error(
        `[${this.apiName}] Failed to retrieve profiles: ${e.message}`,
        { cause: e }
      );
    }
  };

  public getRootFolders = async (): Promise<RootFolder[]> => {
    try {
      const data = await this.getRolling<RootFolder[]>(
        `/rootfolder`,
        undefined,
        3600
      );

      return data;
    } catch (e) {
      throw new Error(
        `[${this.apiName}] Failed to retrieve root folders: ${e.message}`,
        { cause: e }
      );
    }
  };

  public getQueue = async (): Promise<(QueueItem & QueueItemAppendT)[]> => {
    try {
      const response = await this.axios.get<QueueResponse<QueueItemAppendT>>(
        `/queue`,
        {
          params: {
            includeEpisode: true,
          },
        }
      );

      return response.data.records;
    } catch (e) {
      throw new Error(
        `[${this.apiName}] Failed to retrieve queue: ${e.message}`,
        { cause: e }
      );
    }
  };

  public getTags = async (): Promise<Tag[]> => {
    try {
      const response = await this.axios.get<Tag[]>(`/tag`);

      return response.data;
    } catch (e) {
      throw new Error(
        `[${this.apiName}] Failed to retrieve tags: ${e.message}`,
        { cause: e }
      );
    }
  };

  public createTag = async ({ label }: { label: string }): Promise<Tag> => {
    try {
      const response = await this.axios.post<Tag>(`/tag`, {
        label,
      });

      return response.data;
    } catch (e) {
      throw new Error(`[${this.apiName}] Failed to create tag: ${e.message}`, {
        cause: e,
      });
    }
  };

  public renameTag = async ({
    id,
    label,
  }: {
    id: number;
    label: string;
  }): Promise<Tag> => {
    try {
      const response = await this.axios.put<Tag>(`/tag/${id}`, {
        id,
        label,
      });

      return response.data;
    } catch (e) {
      throw new Error(`[${this.apiName}] Failed to rename tag: ${e.message}`, {
        cause: e,
      });
    }
  };

  async refreshMonitoredDownloads(): Promise<void> {
    await this.runCommand('RefreshMonitoredDownloads', {});
  }

  /**
   * Finds the grab that produced a file, by following its import event back
   * through the shared download ID. Returns undefined rather than guessing, as
   * a wrong match would block a release that has nothing wrong with it.
   */
  protected findGrabForFile(
    history: HistoryItem[],
    fileId: number
  ): HistoryItem | undefined {
    const downloadId = history.find(
      (item) =>
        item.eventType === 'downloadFolderImported' &&
        item.data?.fileId === String(fileId)
    )?.downloadId;

    if (!downloadId) {
      return undefined;
    }

    return history.find(
      (item) => item.eventType === 'grabbed' && item.downloadId === downloadId
    );
  }

  /**
   * Deletes a file, blocks the release it came from and searches again.
   *
   * Only a failed delete throws. Once the file is gone the remaining steps are
   * each attempted and reported, so one failing doesn't prevent the others.
   */
  protected async replaceFile({
    fileId,
    getHistory,
    deleteFile,
    monitor,
    search,
  }: {
    fileId: number;
    getHistory: () => Promise<HistoryItem[]>;
    deleteFile: () => Promise<void>;
    monitor: () => Promise<void>;
    search: () => Promise<void>;
  }): Promise<ReplaceFileResult> {
    const attempt = async (step: string, action: () => Promise<unknown>) => {
      try {
        await action();
        return true;
      } catch (e) {
        logger.warn(`Failed to ${step} while replacing a file`, {
          label: `${this.apiName} API`,
          errorMessage: e.message,
          fileId,
        });
        return false;
      }
    };

    let grab: HistoryItem | undefined;
    await attempt('read history', async () => {
      grab = this.findGrabForFile(await getHistory(), fileId);
    });

    await deleteFile();

    // Deleting can unmonitor the title, depending on the *arr settings
    await attempt('monitor', monitor);

    const grabId = grab?.id;
    const releaseBlocked =
      grabId !== undefined &&
      (await attempt('block the release', () =>
        this.axios.post(`/history/failed/${grabId}`)
      ));

    // Blocking only triggers a search if the user has that enabled in *arr,
    // and *arr ignores a duplicate of a command that is already queued
    const searchStarted = await attempt('search', search);

    return {
      downloadId: grab?.downloadId ?? null,
      releaseBlocked,
      searchStarted,
    };
  }

  protected async runCommand(
    commandName: string,
    options: Record<string, unknown>
  ): Promise<void> {
    try {
      await this.axios.post(`/command`, {
        name: commandName,
        ...options,
      });
    } catch (e) {
      throw new Error(`[${this.apiName}] Failed to run command: ${e.message}`, {
        cause: e,
      });
    }
  }
}

export default ServarrBase;
