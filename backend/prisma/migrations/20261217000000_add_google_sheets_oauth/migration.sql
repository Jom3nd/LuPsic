CREATE TYPE "GoogleSheetsConnectionStatus" AS ENUM ('CONNECTED', 'ERROR', 'DISCONNECTED');

CREATE TABLE "GoogleSheetsConnection" (
    "id" TEXT NOT NULL,
    "usuarioId" INTEGER NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'default',
    "googleEmail" TEXT,
    "googleSub" TEXT,
    "refreshTokenEncrypted" TEXT,
    "spreadsheetId" TEXT,
    "spreadsheetName" TEXT,
    "config" JSONB,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "status" "GoogleSheetsConnectionStatus" NOT NULL DEFAULT 'DISCONNECTED',
    "lastSyncAt" TIMESTAMP(3),
    "lastSyncStatus" TEXT,
    "lastSyncError" TEXT,
    "syncLockedUntil" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "GoogleSheetsConnection_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "GoogleSheetsOAuthState" (
    "id" TEXT NOT NULL,
    "stateHash" TEXT NOT NULL,
    "usuarioId" INTEGER NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'default',
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "GoogleSheetsOAuthState_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "GoogleSheetsSyncLog" (
    "id" TEXT NOT NULL,
    "connectionId" TEXT NOT NULL,
    "usuarioId" INTEGER NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'default',
    "status" TEXT NOT NULL DEFAULT 'RUNNING',
    "datasets" JSONB,
    "errorCode" TEXT,
    "errorMessage" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "durationMs" INTEGER,
    CONSTRAINT "GoogleSheetsSyncLog_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "GoogleSheetsConnection_usuarioId_key" ON "GoogleSheetsConnection"("usuarioId");
CREATE INDEX "GoogleSheetsConnection_tenantId_idx" ON "GoogleSheetsConnection"("tenantId");
CREATE INDEX "GoogleSheetsConnection_status_idx" ON "GoogleSheetsConnection"("status");

CREATE UNIQUE INDEX "GoogleSheetsOAuthState_stateHash_key" ON "GoogleSheetsOAuthState"("stateHash");
CREATE INDEX "GoogleSheetsOAuthState_usuarioId_idx" ON "GoogleSheetsOAuthState"("usuarioId");
CREATE INDEX "GoogleSheetsOAuthState_expiresAt_idx" ON "GoogleSheetsOAuthState"("expiresAt");

CREATE INDEX "GoogleSheetsSyncLog_connectionId_startedAt_idx" ON "GoogleSheetsSyncLog"("connectionId", "startedAt");
CREATE INDEX "GoogleSheetsSyncLog_usuarioId_startedAt_idx" ON "GoogleSheetsSyncLog"("usuarioId", "startedAt");

ALTER TABLE "GoogleSheetsConnection" ADD CONSTRAINT "GoogleSheetsConnection_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "Usuario"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "GoogleSheetsOAuthState" ADD CONSTRAINT "GoogleSheetsOAuthState_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "Usuario"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "GoogleSheetsSyncLog" ADD CONSTRAINT "GoogleSheetsSyncLog_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "GoogleSheetsConnection"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "GoogleSheetsSyncLog" ADD CONSTRAINT "GoogleSheetsSyncLog_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "Usuario"("id") ON DELETE CASCADE ON UPDATE CASCADE;
