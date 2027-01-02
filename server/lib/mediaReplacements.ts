import {
  REPLACEMENT_NOTE_MAX_LENGTH,
  REPLACEMENT_REASONS,
} from '@server/constants/replacement';
import { getRepository } from '@server/datasource';
import Issue from '@server/entity/Issue';
import { MediaReplacement } from '@server/entity/MediaReplacement';
import type {
  MediaReplacementResult,
  MediaReplacementsResponse,
} from '@server/interfaces/api/mediaInterfaces';
import logger from '@server/logger';
import { MoreThan } from 'typeorm';
import { z } from 'zod';

const PAGE_SIZE = 100;

export const replacementDetailsSchema = z
  .object({
    reason: z.enum(REPLACEMENT_REASONS).nullish(),
    reasonNote: z.string().trim().max(REPLACEMENT_NOTE_MAX_LENGTH).nullish(),
    issueId: z.number().int().positive().nullish(),
  })
  .transform(({ reason, reasonNote, issueId }) => ({
    reason: reason ?? null,
    reasonNote: (reason === 'other' && reasonNote) || null,
    issueId: issueId ?? null,
  }));

export type ReplacementDetails = z.input<typeof replacementDetailsSchema>;

const belongsToTitle = async (issueId: number, mediaId: number) =>
  (await getRepository(Issue).countBy({
    id: issueId,
    media: { id: mediaId },
  })) > 0;

/**
 * Records a replacement. The file is already gone by now, so a failure is
 * logged and never thrown.
 */
export const recordReplacement = async (
  mediaId: number,
  replacement: Omit<MediaReplacement, 'id' | 'createdAt'>
): Promise<void> => {
  try {
    const { issueId } = replacement;

    await getRepository(MediaReplacement).save(
      new MediaReplacement({
        ...replacement,
        issueId:
          issueId !== null && (await belongsToTitle(issueId, mediaId))
            ? issueId
            : null,
        createdAt: new Date(),
      })
    );
  } catch (e) {
    logger.error('Failed to save a record of a replaced file', {
      label: 'Media',
      mediaId,
      errorMessage: e.message,
    });
  }
};

const toResult = ({
  startedById,
  startedByName,
  startedAt,
  createdAt,
  ...replacement
}: MediaReplacement): MediaReplacementResult => ({
  ...replacement,
  startedAt: startedAt.toISOString(),
  createdAt: createdAt.toISOString(),
  startedBy: { id: startedById, displayName: startedByName },
});

/** Lists replacements oldest first, continuing after the given ID. */
export const listReplacements = async (
  afterId: number
): Promise<MediaReplacementsResponse> => {
  // One extra row shows whether there is another page
  const replacements = await getRepository(MediaReplacement).find({
    where: { id: MoreThan(afterId) },
    order: { id: 'ASC' },
    take: PAGE_SIZE + 1,
  });

  return {
    results: replacements.slice(0, PAGE_SIZE).map(toResult),
    hasMore: replacements.length > PAGE_SIZE,
  };
};
