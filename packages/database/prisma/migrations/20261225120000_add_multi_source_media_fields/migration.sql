-- AlterTable
ALTER TABLE "Video"
  ADD COLUMN "mediaStorageKey" TEXT,
  ADD COLUMN "mediaMimeType" TEXT,
  ADD COLUMN "mediaSizeBytes" INTEGER,
  ADD COLUMN "sourceText" TEXT;

