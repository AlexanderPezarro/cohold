-- AlterTable
ALTER TABLE "agent_actions" ADD COLUMN "dedupe_key" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "agent_actions_dedupe_key_key" ON "agent_actions"("dedupe_key");

