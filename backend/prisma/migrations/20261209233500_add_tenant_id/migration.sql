-- Backfill existing records with the default tenant before removing the database default.
ALTER TABLE "Usuario"
ADD COLUMN "tenantId" TEXT NOT NULL DEFAULT 'default';

ALTER TABLE "Agendamento"
ADD COLUMN "tenantId" TEXT NOT NULL DEFAULT 'default';

ALTER TABLE "Sala"
ADD COLUMN "tenantId" TEXT NOT NULL DEFAULT 'default';

ALTER TABLE "Paciente"
ADD COLUMN "tenantId" TEXT NOT NULL DEFAULT 'default';

ALTER TABLE "Sessao"
ADD COLUMN "tenantId" TEXT NOT NULL DEFAULT 'default';

ALTER TABLE "IAResponse"
ADD COLUMN "tenantId" TEXT NOT NULL DEFAULT 'default';

DROP INDEX "Agendamento_usuarioId_dataHoraInicio_idx";
DROP INDEX "Agendamento_salaId_dataHoraInicio_idx";

CREATE INDEX "Usuario_tenantId_idx" ON "Usuario"("tenantId");
CREATE INDEX "Agendamento_tenantId_usuarioId_dataHoraInicio_idx"
ON "Agendamento"("tenantId", "usuarioId", "dataHoraInicio");
CREATE INDEX "Agendamento_tenantId_salaId_dataHoraInicio_idx"
ON "Agendamento"("tenantId", "salaId", "dataHoraInicio");
CREATE INDEX "Sala_tenantId_idx" ON "Sala"("tenantId");
CREATE INDEX "Paciente_tenantId_idx" ON "Paciente"("tenantId");
CREATE INDEX "Sessao_tenantId_idx" ON "Sessao"("tenantId");
CREATE INDEX "IAResponse_tenantId_idx" ON "IAResponse"("tenantId");
