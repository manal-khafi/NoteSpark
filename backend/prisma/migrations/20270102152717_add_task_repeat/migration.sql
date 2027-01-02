-- CreateEnum
CREATE TYPE "TaskRepeat" AS ENUM ('daily', 'weekly', 'monthly');

-- AlterTable
ALTER TABLE "tasks" ADD COLUMN     "repeat" "TaskRepeat",
ADD COLUMN     "repeat_day" SMALLINT,
ADD COLUMN     "repeat_untouched" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "repeated_from_id" INTEGER;

-- CreateIndex
CREATE UNIQUE INDEX "tasks_repeated_from_id_key" ON "tasks"("repeated_from_id");

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_repeated_from_id_fkey" FOREIGN KEY ("repeated_from_id") REFERENCES "tasks"("id") ON DELETE SET NULL ON UPDATE CASCADE;

