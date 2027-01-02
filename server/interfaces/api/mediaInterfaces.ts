import type { SearchMissingResult } from '@server/api/servarr/base';
import type { MediaType } from '@server/constants/media';
import type { ReplacementReason } from '@server/constants/replacement';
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

export interface SearchMediaResponse {
  result: SearchMissingResult;
}

export interface MediaReplacementResult {
  id: number;
  startedAt: string;
  createdAt: string;
  mediaType: MediaType;
  tmdbId: number;
  tvdbId: number | null;
  is4k: boolean;
  is3d: boolean;
  /** Seerr's own number for the Radarr/Sonarr server. */
  serviceId: number;
  /** The movie or series in Radarr/Sonarr. */
  externalServiceId: number;
  /** Null for movies, which also have no episode numbers. */
  seasonNumber: number | null;
  episodeNumbers: number[];
  downloadId: string | null;
  releaseBlocked: boolean;
  searchStarted: boolean;
  reason: ReplacementReason | null;
  reasonNote: string | null;
  startedBy: { id: number; displayName: string };
  viaApiKey: boolean;
  issueId: number | null;
}

export interface MediaReplacementsResponse {
  results: MediaReplacementResult[];
  hasMore: boolean;
}
