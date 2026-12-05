-- Tasks: own workspace (for tasks without a note), optional note (kept when the note is
-- deleted), takeaway link, who completed it, date-only due date, and the due-soon marker.
-- DropForeignKey
ALTER TABLE "tasks" DROP CONSTRAINT "tasks_note_id_fkey";

-- AlterTable
ALTER TABLE "tasks" ADD COLUMN     "completed_by" INTEGER,
ADD COLUMN     "due_soon_notified_for" DATE,
ADD COLUMN     "takeaway_id" INTEGER,
ADD COLUMN     "workspace_id" INTEGER,
ALTER COLUMN "note_id" DROP NOT NULL,
ALTER COLUMN "due_date" SET DATA TYPE DATE;

-- Existing tasks take their note's workspace, then the column is required.
UPDATE "tasks" t SET "workspace_id" = n."workspace_id" FROM "notes" n WHERE n."id" = t."note_id";
ALTER TABLE "tasks" ALTER COLUMN "workspace_id" SET NOT NULL;

-- CreateIndex
CREATE INDEX "tasks_workspace_id_status_idx" ON "tasks"("workspace_id", "status");

-- CreateIndex
CREATE INDEX "tasks_workspace_id_assigned_to_idx" ON "tasks"("workspace_id", "assigned_to");

-- CreateIndex
CREATE INDEX "tasks_workspace_id_created_by_idx" ON "tasks"("workspace_id", "created_by");

-- CreateIndex
CREATE INDEX "tasks_note_id_idx" ON "tasks"("note_id");

-- CreateIndex
CREATE INDEX "tasks_takeaway_id_idx" ON "tasks"("takeaway_id");

-- CreateIndex
CREATE INDEX "tasks_status_due_date_idx" ON "tasks"("status", "due_date");

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_note_id_fkey" FOREIGN KEY ("note_id") REFERENCES "notes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_takeaway_id_fkey" FOREIGN KEY ("takeaway_id") REFERENCES "takeaways"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_completed_by_fkey" FOREIGN KEY ("completed_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
