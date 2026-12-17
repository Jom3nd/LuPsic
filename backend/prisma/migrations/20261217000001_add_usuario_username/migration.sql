-- AlterTable
ALTER TABLE "Usuario" ADD COLUMN "username" TEXT;
ALTER TABLE "Usuario" ADD COLUMN "deveAlterarSenha" BOOLEAN NOT NULL DEFAULT false;

-- CreateIndex
CREATE UNIQUE INDEX "Usuario_tenantId_username_key" ON "Usuario"("tenantId", "username");
