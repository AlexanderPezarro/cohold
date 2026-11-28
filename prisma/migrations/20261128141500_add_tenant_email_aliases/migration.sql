-- CreateTable
CREATE TABLE "tenant_email_aliases" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenant_id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "tenant_email_aliases_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "tenant_email_aliases_email_idx" ON "tenant_email_aliases"("email");

-- CreateIndex
CREATE UNIQUE INDEX "tenant_email_aliases_tenant_id_email_key" ON "tenant_email_aliases"("tenant_id", "email");

