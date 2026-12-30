import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddMediaReplacements1798664353000 implements MigrationInterface {
  name = 'AddMediaReplacements1798664353000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "media_replacement" ("id" integer PRIMARY KEY AUTOINCREMENT NOT NULL, "startedAt" datetime NOT NULL, "createdAt" datetime NOT NULL, "mediaType" varchar NOT NULL, "tmdbId" integer NOT NULL, "tvdbId" integer, "is4k" boolean NOT NULL DEFAULT (0), "is3d" boolean NOT NULL DEFAULT (0), "serviceId" integer NOT NULL, "externalServiceId" integer NOT NULL, "seasonNumber" integer, "episodeNumbers" text NOT NULL, "downloadId" varchar, "releaseBlocked" boolean NOT NULL, "searchStarted" boolean NOT NULL, "reason" varchar, "reasonNote" varchar, "startedById" integer NOT NULL, "startedByName" varchar NOT NULL, "viaApiKey" boolean NOT NULL DEFAULT (0), "issueId" integer)`
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "media_replacement"`);
  }
}
