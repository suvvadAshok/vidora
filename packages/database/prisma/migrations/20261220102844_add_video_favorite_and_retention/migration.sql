-- AlterTable
ALTER TABLE "Video" ADD COLUMN     "expiresAt" TIMESTAMP(3),
ADD COLUMN     "isFavorite" BOOLEAN NOT NULL DEFAULT false;

-- CreateIndex
CREATE INDEX "Video_isFavorite_expiresAt_idx" ON "Video"("isFavorite", "expiresAt");
