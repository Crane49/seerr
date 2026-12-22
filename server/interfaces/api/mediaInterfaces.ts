import type Media from '@server/entity/Media';
import type { User } from '@server/entity/User';
import type { PaginatedResponse } from './common';

export interface MediaResultsResponse extends PaginatedResponse {
  results: Media[];
}

export interface MediaWatchDataResponse {
  data?: {
    users: User[];
    playCount: number;
    playCount7Days: number;
    playCount30Days: number;
  };
  data4k?: {
    users: User[];
    playCount: number;
    playCount7Days: number;
    playCount30Days: number;
  };
}

export interface MediaFile {
  id: number;
  name: string;
  size: number;
  quality?: string;
  /** Only set for series. A single file can contain several episodes. */
  seasonNumber?: number;
  episodes?: { episodeNumber: number; title: string }[];
}

export interface MediaFilesResponse {
  files: MediaFile[];
}

export interface ReplaceMediaFileResponse {
  releaseBlocked: boolean;
  searchStarted: boolean;
}
