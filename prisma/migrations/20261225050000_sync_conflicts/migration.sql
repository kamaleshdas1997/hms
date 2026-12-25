-- AlterTable
ALTER TABLE "hms"."sync_changes" ADD COLUMN "base" JSONB,
ADD COLUMN "resolves" UUID,
ADD COLUMN "conflicts" JSONB,
ADD COLUMN "choices" JSONB;
