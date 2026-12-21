import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddUserSignInLinks1797894697348 implements MigrationInterface {
  name = 'AddUserSignInLinks1797894697348';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "user" ADD "signInLinkHash" character varying`
    );
    await queryRunner.query(
      `ALTER TABLE "user" ADD "signInLinkExpiresAt" TIMESTAMP WITH TIME ZONE`
    );
    // Plex Home profile users used to be saved with the owner's Plex token.
    await queryRunner.query(
      `UPDATE "user" SET "plexToken" = NULL WHERE "userType" = 5`
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "user" DROP COLUMN "signInLinkExpiresAt"`
    );
    await queryRunner.query(`ALTER TABLE "user" DROP COLUMN "signInLinkHash"`);
  }
}
