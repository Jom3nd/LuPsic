import axios from 'axios';
import { createHmac, randomBytes } from 'crypto';
import prisma from '../lib/prisma';

interface ExportarSheetsInput {
  profissionalId: number;
  tenantId: string;
}

function getConfiguracao() {
  const url = process.env.GOOGLE_SHEETS_WEBHOOK_URL?.trim();
  const secret = process.env.GOOGLE_SHEETS_WEBHOOK_SECRET;

  if (!url || !secret) {
    throw new Error('Integração Google Sheets não configurada no backend');
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(url);
  } catch {
    throw new Error('URL do Apps Script inválida');
  }

  if (parsedUrl.protocol !== 'https:') {
    throw new Error('A URL do Apps Script deve usar HTTPS');
  }

  return { url, secret };
}

export async function exportarParaGoogleSheets({
  profissionalId,
  tenantId,
}: ExportarSheetsInput) {
  const { url, secret } = getConfiguracao();
  const conteudo: Record<string, unknown> = {};

  {
    const pacientes = await prisma.paciente.findMany({
      where: { profissionalId },
      select: {
        id: true,
        idade: true,
        criadoEm: true,
        usuario: { select: { nome: true, email: true } },
      },
      orderBy: { id: 'asc' },
      take: 5000,
    });

    conteudo.pacientes = pacientes.map(({ id, idade, criadoEm, usuario }) => ({
      id,
      nome: usuario?.nome ?? '',
      email: usuario?.email ?? '',
      idade,
      criadoEm: criadoEm.toISOString(),
    }));
  }

  {
    const sessoes = await prisma.sessao.findMany({
      where: { usuarioId: profissionalId },
      select: {
        id: true,
        dataHoraInicio: true,
        status: true,
        pacienteId: true,
        paciente: { select: { usuario: { select: { nome: true } } } },
      },
      orderBy: { dataHoraInicio: 'asc' },
      take: 5000,
    });

    // Observações e respostas clínicas são deliberadamente excluídas.
    conteudo.agenda = sessoes.map(({ id, dataHoraInicio, status, pacienteId, paciente }) => ({
      id,
      pacienteId,
      paciente: paciente.usuario?.nome ?? '',
      dataHoraInicio: dataHoraInicio.toISOString(),
      status,
    }));
  }

  const timestamp = new Date().toISOString();
  const nonce = randomBytes(16).toString('hex');
  const signedPayload = JSON.stringify({ action: 'exportar', tenantId, datasets: conteudo });
  const assinatura = createHmac('sha256', secret)
    .update(`${timestamp}.${nonce}.${signedPayload}`)
    .digest('hex');

  try {
    const response = await axios.post(url, {
      action: 'exportar',
      tenantId,
      timestamp,
      nonce,
      datasets: conteudo,
      assinatura,
    }, {
      timeout: 20_000,
      maxRedirects: 5,
      headers: { 'Content-Type': 'application/json' },
    });

    if (response.data?.ok === false) {
      throw new Error(typeof response.data.error === 'string' ? response.data.error : 'Apps Script recusou a exportação');
    }

    return {
      ok: true,
      exported: Object.fromEntries(Object.entries(conteudo).map(([key, rows]) => [key, (rows as unknown[]).length])),
    };
  } catch (error) {
    if (axios.isAxiosError(error)) {
      const detail = error.response?.data?.error;
      throw new Error(typeof detail === 'string' ? detail : 'Falha ao enviar dados ao Google Sheets');
    }
    throw error;
  }
}
