export const REPLACEMENT_REASONS = [
  'wrong_language',
  'wrong_title',
  'bad_quality',
  'other',
] as const;

export type ReplacementReason = (typeof REPLACEMENT_REASONS)[number];

export const REPLACEMENT_NOTE_MAX_LENGTH = 200;
