import type { MediaType } from '@server/constants/media';
import type { ReplacementReason } from '@server/constants/replacement';
import { DbAwareColumn } from '@server/utils/DbColumnHelper';
import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

/**
 * A file that was replaced through Seerr.
 *
 * Deliberately has no relations: clearing a title's data or deleting a user
 * must not erase what was replaced or who did it.
 */
@Entity()
export class MediaReplacement {
  @PrimaryGeneratedColumn()
  public id: number;

  /** When the replacement was requested, before anything was changed. */
  @DbAwareColumn({ type: 'datetime' })
  public startedAt: Date;

  /** When this record was saved. */
  @DbAwareColumn({ type: 'datetime' })
  public createdAt: Date;

  @Column({ type: 'varchar' })
  public mediaType: MediaType;

  @Column({ type: 'integer' })
  public tmdbId: number;

  @Column({ type: 'integer', nullable: true })
  public tvdbId: number | null;

  @Column({ default: false })
  public is4k: boolean;

  @Column({ default: false })
  public is3d: boolean;

  /** Seerr's own number for the Radarr/Sonarr server. */
  @Column({ type: 'integer' })
  public serviceId: number;

  /** The movie or series in Radarr/Sonarr. */
  @Column({ type: 'integer' })
  public externalServiceId: number;

  @Column({ type: 'integer', nullable: true })
  public seasonNumber: number | null;

  @Column({ type: 'simple-json' })
  public episodeNumbers: number[];

  /** The download the old file came from, if Radarr/Sonarr still knows it. */
  @Column({ type: 'varchar', nullable: true })
  public downloadId: string | null;

  @Column()
  public releaseBlocked: boolean;

  @Column()
  public searchStarted: boolean;

  @Column({ type: 'varchar', nullable: true })
  public reason: ReplacementReason | null;

  @Column({ type: 'varchar', nullable: true })
  public reasonNote: string | null;

  @Column({ type: 'integer' })
  public startedById: number;

  @Column({ type: 'varchar' })
  public startedByName: string;

  @Column({ default: false })
  public viaApiKey: boolean;

  @Column({ type: 'integer', nullable: true })
  public issueId: number | null;

  constructor(init?: Partial<MediaReplacement>) {
    Object.assign(this, init);
  }
}
