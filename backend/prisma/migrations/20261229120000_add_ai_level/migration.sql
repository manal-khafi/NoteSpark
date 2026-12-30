-- CreateEnum
CREATE TYPE "AiLevel" AS ENUM ('off', 'local', 'external');

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "ai_level" "AiLevel" NOT NULL DEFAULT 'external';

-- AlterTable
ALTER TABLE "workspaces" ADD COLUMN     "ai_level" "AiLevel" NOT NULL DEFAULT 'external';

