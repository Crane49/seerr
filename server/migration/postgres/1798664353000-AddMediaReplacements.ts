import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddMediaReplacements1798664353000 implements MigrationInterface {
  name = 'AddMediaReplacements1798664353000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "media_replacement" ("id" SERIAL NOT NULL, "startedAt" TIMESTAMP WITH TIME ZONE NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL, "mediaType" character varying NOT NULL, "tmdbId" integer NOT NULL, "tvdbId" integer, "is4k" boolean NOT NULL DEFAULT false, "is3d" boolean NOT NULL DEFAULT false, "serviceId" integer NOT NULL, "externalServiceId" integer NOT NULL, "seasonNumber" integer, "episodeNumbers" text NOT NULL, "downloadId" character varying, "releaseBlocked" boolean NOT NULL, "searchStarted" boolean NOT NULL, "reason" character varying, "reasonNote" character varying, "startedById" integer NOT NULL, "startedByName" character varying NOT NULL, "viaApiKey" boolean NOT NULL DEFAULT false, "issueId" integer, CONSTRAINT "PK_media_replacement" PRIMARY KEY ("id"))`
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "media_replacement"`);
  }
}
