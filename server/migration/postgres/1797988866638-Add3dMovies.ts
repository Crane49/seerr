import type { MigrationInterface, QueryRunner } from 'typeorm';

export class Add3dMovies1797988866638 implements MigrationInterface {
  name = 'Add3dMovies1797988866638';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "media" ADD "status3d" integer NOT NULL DEFAULT '1'`
    );
    await queryRunner.query(`ALTER TABLE "media" ADD "serviceId3d" integer`);
    await queryRunner.query(
      `ALTER TABLE "media" ADD "externalServiceId3d" integer`
    );
    await queryRunner.query(
      `ALTER TABLE "media" ADD "externalServiceSlug3d" character varying`
    );
    await queryRunner.query(
      `ALTER TABLE "media" ADD "ratingKey3d" character varying`
    );
    await queryRunner.query(
      `ALTER TABLE "media_request" ADD "is3d" boolean NOT NULL DEFAULT false`
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_fc0fec4defc9108bf3f8528fa3" ON "media" ("status3d") `
    );
    // Titles are blocklisted in every version
    await queryRunner.query(
      `UPDATE "media" SET "status3d" = 6 WHERE "status" = 6`
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX "public"."IDX_fc0fec4defc9108bf3f8528fa3"`
    );
    await queryRunner.query(`ALTER TABLE "media_request" DROP COLUMN "is3d"`);
    await queryRunner.query(`ALTER TABLE "media" DROP COLUMN "ratingKey3d"`);
    await queryRunner.query(
      `ALTER TABLE "media" DROP COLUMN "externalServiceSlug3d"`
    );
    await queryRunner.query(
      `ALTER TABLE "media" DROP COLUMN "externalServiceId3d"`
    );
    await queryRunner.query(`ALTER TABLE "media" DROP COLUMN "serviceId3d"`);
    await queryRunner.query(`ALTER TABLE "media" DROP COLUMN "status3d"`);
  }
}
