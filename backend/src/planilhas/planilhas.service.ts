import { randomUUID } from 'crypto';
import bcrypt from 'bcrypt';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import type { StatusAgendamento } from '@prisma/client';
import prisma from '../lib/prisma';
import * as pacienteService from '../paciente/paciente.service';
import {
  batchUpdateSheetValues,
  clearSheetValues,
  createGoogleSpreadsheet,
  ensureGoogleSpreadsheetTabs,
  fetchSheetValues,
  fetchSpreadsheetMetadata,
} from '../integracoes/google-sheets.google-api';
import { getValidGoogleAccessToken } from '../integracoes/google-sheets-oauth.service';
import { GoogleSheetsError, assertSpreadsheetId } from '../integracoes/google-sheets.types';
import { mapSheets } from './planilhas.mapper';
import { readGoogleValues, readSpreadsheetFile } from './planilhas.sheet-reader';
import {
  PLANILHA_DATASET_FIELDS,
  PLANILHA_EXPORT_HEADERS,
  PlanilhaError,
  type PlanilhaConfirmResult,
  type PlanilhaDataset,
  type PlanilhaImportSummary,
  type PlanilhaPreview,
  type PlanilhaRowError,
  type PlanilhaSheet,
  type RawPlanilhaSheet,
} from './planilhas.types';

const PREVIEW_MAX_ROWS = 2000;
const CONFIRM_MAX_ROWS = 1000;
const UPLOAD_MAX_BYTES = 8 * 1024 * 1024;
const GOOGLE_READ_MAX_ROWS = 5000;
const WRITE_CHUNK_ROWS = 500;
const EXPORT_MAX_ROWS = 5000;
const DEFAULT_TABS = ['Pacientes', 'Agendamentos'] as const;
const ALLOWED_STATUS: StatusAgendamento[] = ['PENDENTE', 'CONFIRMADO', 'CANCELADO'];

class RowValidationError extends Error {}

function quoteSheetName(sheetName: string): string {
  return `'${sheetName.replace(/'/g, "''")}'`;
}

function sanitizeCellValue(value: unknown): string | number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (value === null || value === undefined) return '';
  const text = String(value);
  if (/^[=+\-@\t\r]/.test(text)) return `'${text}`;
  return text;
}

function normalizeTitle(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const cleaned = value.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100);
  return cleaned || fallback;
}

function asErrorMessage(error: unknown): string {
  if (error instanceof RowValidationError) return error.message;
  if (error instanceof PlanilhaError || error instanceof GoogleSheetsError) return error.message;
  if (error instanceof Error) {
    if (error.name === 'PrismaClientKnownRequestError') {
      const code = (error as Error & { code?: string }).code;
      if (code === 'P2002') return 'E-mail já cadastrado no LuPsic';
    }
    return 'Não foi possível salvar o registro';
  }
  return 'Não foi possível salvar o registro';
}

async function fetchTabValues(
  accessToken: string,
  spreadsheetId: string,
  tabTitle: string,
): Promise<unknown[][]> {
  try {
    return await fetchSheetValues(
      accessToken,
      spreadsheetId,
      `${quoteSheetName(tabTitle)}!A1:ZZ${GOOGLE_READ_MAX_ROWS + 1}`,
    );
  } catch (error) {
    if (
      error instanceof GoogleSheetsError &&
      (error.code === 'TAB_NOT_FOUND' || error.code === 'GOOGLE_BAD_REQUEST')
    ) {
      return [];
    }
    throw error;
  }
}

export async function previewGoogleSpreadsheet(
  usuarioId: number,
  rawSpreadsheetId: unknown,
): Promise<PlanilhaPreview> {
  const spreadsheetId = assertSpreadsheetId(rawSpreadsheetId);
  const accessToken = await getValidGoogleAccessToken(usuarioId);
  const metadata = await fetchSpreadsheetMetadata(accessToken, spreadsheetId);
  const tabs = metadata.tabs.slice(0, 12);
  const sheetsWithValues = await Promise.all(
    tabs.map(async (tab) => ({
      title: tab.title,
      values: await fetchTabValues(accessToken, spreadsheetId, tab.title),
    })),
  );

  const rawSheets = await readGoogleValues(sheetsWithValues);
  const sheets = await mapSheets(rawSheets, { maxRows: PREVIEW_MAX_ROWS });

  return {
    source: 'google',
    spreadsheetId,
    spreadsheetName: metadata.spreadsheetName,
    spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${encodeURIComponent(spreadsheetId)}/edit`,
    sheets,
  };
}

export async function previewSpreadsheetFile(
  _usuarioId: number,
  buffer: Buffer,
  rawFilename: unknown,
): Promise<PlanilhaPreview> {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new PlanilhaError('Arquivo vazio ou inválido', 400, 'INVALID_FILE');
  }
  if (buffer.length > UPLOAD_MAX_BYTES) {
    throw new PlanilhaError('Arquivo maior que o limite de 8 MB', 413, 'FILE_TOO_LARGE');
  }

  const rawName = typeof rawFilename === 'string' ? rawFilename.trim() : '';
  const filename = path.basename(rawName.replace(/\\/g, '/')).slice(0, 200);
  if (!filename) {
    throw new PlanilhaError('Nome do arquivo não informado', 400, 'INVALID_FILENAME');
  }
  const extension = path.extname(filename).toLowerCase();
  if (!['.csv', '.xlsx', '.xlsm'].includes(extension)) {
    throw new PlanilhaError('Formato não suportado. Envie um arquivo CSV ou XLSX.', 400, 'UNSUPPORTED_FILE');
  }

  const directory = await fs.mkdtemp(path.join(os.tmpdir(), `lupsic-planilhas-${randomUUID()}-`));
  const filePath = path.join(directory, `upload${extension}`);
  try {
    await fs.writeFile(filePath, buffer);
    const rawSheets = await readSpreadsheetFile(filePath);
    const sheets = await mapSheets(rawSheets, { maxRows: PREVIEW_MAX_ROWS });
    return {
      source: 'file',
      spreadsheetName: filename,
      sheets,
    };
  } finally {
    await fs.rm(directory, { recursive: true, force: true }).catch(() => undefined);
  }
}

function previewSheetFromHeaders(
  title: string,
  dataset: Exclude<PlanilhaDataset, 'desconhecido'>,
  headers: string[],
  rows: Record<string, string>[],
): PlanilhaSheet {
  return {
    title,
    dataset,
    headers: [...headers],
    rawHeaders: [...headers],
    mapping: Object.fromEntries(headers.map((header) => [header, header])),
    unmappedHeaders: [],
    rows,
    rowCount: rows.length,
    totalRows: rows.length,
    truncated: false,
    aiAssisted: false,
  };
}

export async function createSpreadsheetForUser(
  usuarioId: number,
  rawTitle?: unknown,
): Promise<PlanilhaPreview> {
  const title = normalizeTitle(rawTitle, 'LuPsic - Planilhas');
  const accessToken = await getValidGoogleAccessToken(usuarioId);
  const created = await createGoogleSpreadsheet(accessToken, title, [...DEFAULT_TABS]);

  const headersByDataset: Record<'pacientes' | 'agendamentos', string[]> = {
    pacientes: [...PLANILHA_EXPORT_HEADERS.pacientes],
    agendamentos: [...PLANILHA_EXPORT_HEADERS.agendamentos],
  };

  await batchUpdateSheetValues(accessToken, created.spreadsheetId, [
    { range: `${quoteSheetName('Pacientes')}!A1`, values: [headersByDataset.pacientes] },
    { range: `${quoteSheetName('Agendamentos')}!A1`, values: [headersByDataset.agendamentos] },
  ]);

  const sheets: PlanilhaSheet[] = [
    previewSheetFromHeaders('Pacientes', 'pacientes', headersByDataset.pacientes, []),
    previewSheetFromHeaders('Agendamentos', 'agendamentos', headersByDataset.agendamentos, []),
  ];

  return {
    source: 'create',
    spreadsheetId: created.spreadsheetId,
    spreadsheetName: created.spreadsheetName,
    spreadsheetUrl: created.spreadsheetUrl,
    sheets,
  };
}

async function writeDatasetToTab(
  accessToken: string,
  spreadsheetId: string,
  tabTitle: string,
  headers: string[],
  records: Array<Record<string, string>>,
): Promise<void> {
  const quoted = quoteSheetName(tabTitle);
  await clearSheetValues(accessToken, spreadsheetId, `${quoted}!A:ZZ`);

  const rows = records.map((record) =>
    headers.map((header) => sanitizeCellValue(record[header] ?? '')),
  );
  const allRows: unknown[][] = [headers, ...rows];
  for (let offset = 0; offset < allRows.length; offset += WRITE_CHUNK_ROWS) {
    const chunk = allRows.slice(offset, offset + WRITE_CHUNK_ROWS);
    await batchUpdateSheetValues(accessToken, spreadsheetId, [
      { range: `${quoted}!A${offset + 1}`, values: chunk },
    ]);
  }
}

export async function exportDataToGoogle(
  usuarioId: number,
  payload: unknown,
): Promise<PlanilhaPreview & { exported: { pacientes: number; agendamentos: number } }> {
  if (payload !== undefined && payload !== null && (typeof payload !== 'object' || Array.isArray(payload))) {
    throw new PlanilhaError('Dados de exportação inválidos', 400, 'INVALID_EXPORT');
  }
  const body = (payload ?? {}) as { spreadsheetId?: unknown; titulo?: unknown };
  const accessToken = await getValidGoogleAccessToken(usuarioId);

  let spreadsheetId: string;
  let spreadsheetName: string;
  let spreadsheetUrl: string;

  if (typeof body.spreadsheetId === 'string' && body.spreadsheetId.trim()) {
    spreadsheetId = assertSpreadsheetId(body.spreadsheetId);
    const ensured = await ensureGoogleSpreadsheetTabs(accessToken, spreadsheetId, [...DEFAULT_TABS]);
    spreadsheetName = ensured.spreadsheetName;
    spreadsheetUrl = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(spreadsheetId)}/edit`;
  } else {
    const title = normalizeTitle(body.titulo, 'LuPsic - Dados exportados');
    const created = await createGoogleSpreadsheet(accessToken, title, [...DEFAULT_TABS]);
    spreadsheetId = created.spreadsheetId;
    spreadsheetName = created.spreadsheetName;
    spreadsheetUrl = created.spreadsheetUrl;
  }

  const [user, pacientes, agendamentos] = await Promise.all([
    prisma.usuario.findUnique({ where: { id: usuarioId }, select: { email: true } }),
    prisma.paciente.findMany({
      where: { profissionalId: usuarioId },
      select: {
        id: true,
        idade: true,
        usuario: { select: { nome: true, email: true } },
      },
      orderBy: { id: 'asc' },
      take: EXPORT_MAX_ROWS,
    }),
    prisma.agendamento.findMany({
      where: { usuarioId },
      select: {
        id: true,
        pacienteId: true,
        dataHoraInicio: true,
        dataHoraFim: true,
        status: true,
        observacao: true,
        paciente: { select: { usuario: { select: { nome: true, email: true } } } },
        sala: { select: { nome: true, numeroDaSala: true } },
      },
      orderBy: { dataHoraInicio: 'asc' },
      take: EXPORT_MAX_ROWS,
    }),
  ]);

  const pacienteHeaders = [...PLANILHA_EXPORT_HEADERS.pacientes];
  const agendamentoHeaders = [...PLANILHA_EXPORT_HEADERS.agendamentos];

  const pacienteRecords: Record<string, string>[] = pacientes.map((paciente) => ({
    id: String(paciente.id),
    nome: paciente.usuario?.nome ?? '',
    email: paciente.usuario?.email ?? '',
    idade: String(paciente.idade),
  }));

  const agendamentoRecords: Record<string, string>[] = agendamentos.map((agendamento) => ({
    id: String(agendamento.id),
    pacienteId: String(agendamento.pacienteId),
    paciente: agendamento.paciente.usuario?.nome ?? '',
    pacienteEmail: agendamento.paciente.usuario?.email ?? '',
    profissionalEmail: user?.email ?? '',
    sala: agendamento.sala?.nome ?? '',
    salaNumero: String(agendamento.sala?.numeroDaSala ?? ''),
    dataHoraInicio: agendamento.dataHoraInicio.toISOString(),
    dataHoraFim: agendamento.dataHoraFim.toISOString(),
    status: agendamento.status,
    observacao: agendamento.observacao ?? '',
  }));

  await writeDatasetToTab(accessToken, spreadsheetId, 'Pacientes', pacienteHeaders, pacienteRecords);
  await writeDatasetToTab(
    accessToken,
    spreadsheetId,
    'Agendamentos',
    agendamentoHeaders,
    agendamentoRecords,
  );

  return {
    source: 'export',
    spreadsheetId,
    spreadsheetName,
    spreadsheetUrl,
    sheets: [
      previewSheetFromHeaders('Pacientes', 'pacientes', pacienteHeaders, pacienteRecords),
      previewSheetFromHeaders('Agendamentos', 'agendamentos', agendamentoHeaders, agendamentoRecords),
    ],
    exported: {
      pacientes: pacienteRecords.length,
      agendamentos: agendamentoRecords.length,
    },
  };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function fieldText(record: Record<string, unknown>, key: string, maxLength = 500): string {
  const value = record[key];
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') {
    throw new RowValidationError(`Campo ${key} inválido`);
  }
  const text = String(value).trim();
  if (text.length > maxLength) {
    throw new RowValidationError(`Campo ${key} excede o tamanho máximo`);
  }
  return text;
}

function parsePositiveInt(value: string, label: string): number | null {
  if (!value) return null;
  if (!/^\d+$/.test(value)) throw new RowValidationError(`${label} inválido`);
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) throw new RowValidationError(`${label} inválido`);
  return parsed;
}

function parseIdade(record: Record<string, unknown>): number {
  const raw = fieldText(record, 'idade', 10);
  if (!raw) throw new RowValidationError('Idade é obrigatória');
  if (!/^\d+$/.test(raw)) throw new RowValidationError('Idade inválida');
  const idade = Number(raw);
  if (!Number.isInteger(idade) || idade < 0 || idade > 130) {
    throw new RowValidationError('Idade inválida');
  }
  return idade;
}

function parseEmail(record: Record<string, unknown>, key = 'email'): string {
  const email = fieldText(record, key, 254).toLowerCase();
  if (!email) throw new RowValidationError(key === 'email' ? 'E-mail é obrigatório' : 'E-mail do paciente é obrigatório');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new RowValidationError(key === 'email' ? 'E-mail inválido' : 'E-mail do paciente inválido');
  }
  return email;
}

function parseDateTime(value: string, label: string): Date {
  const text = value.trim();
  if (!text) throw new RowValidationError(`${label} é obrigatória`);
  let parsed: Date;
  const brMatch = text.match(
    /^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/,
  );
  if (brMatch) {
    const day = Number(brMatch[1]);
    const month = Number(brMatch[2]);
    const year = Number(brMatch[3]);
    const hour = Number(brMatch[4] ?? 0);
    const minute = Number(brMatch[5] ?? 0);
    const second = Number(brMatch[6] ?? 0);
    parsed = new Date(year, month - 1, day, hour, minute, second);
    if (
      parsed.getFullYear() !== year ||
      parsed.getMonth() !== month - 1 ||
      parsed.getDate() !== day ||
      parsed.getHours() !== hour ||
      parsed.getMinutes() !== minute
    ) {
      throw new RowValidationError(`${label} inválida`);
    }
  } else {
    parsed = new Date(text);
  }
  if (!(parsed instanceof Date) || Number.isNaN(parsed.getTime())) {
    throw new RowValidationError(`${label} inválida`);
  }
  return parsed;
}

function emptySummary(): PlanilhaImportSummary {
  return { created: 0, updated: 0, skipped: 0, errors: [] };
}

function pushError(summary: PlanilhaImportSummary, row: number, message: string): void {
  summary.skipped += 1;
  if (summary.errors.length < 500) summary.errors.push({ row, message } as PlanilhaRowError);
}

async function importPacientes(
  usuarioId: number,
  rows: unknown[],
): Promise<PlanilhaImportSummary> {
  const summary = emptySummary();

  for (let index = 0; index < rows.length; index += 1) {
    const rowNumber = index + 1;
    const record = asRecord(rows[index]);
    if (!record) {
      pushError(summary, rowNumber, 'Linha inválida');
      continue;
    }

    try {
      const sheetId = parsePositiveInt(fieldText(record, 'id', 20), 'ID');
      const nome = fieldText(record, 'nome', 200);
      if (!nome) throw new RowValidationError('Nome é obrigatório');
      const email = parseEmail(record);
      const idade = parseIdade(record);

      if (sheetId !== null) {
        const byId = await prisma.paciente.findUnique({
          where: { id: sheetId },
          select: {
            id: true,
            profissionalId: true,
            usuarioId: true,
            usuario: { select: { email: true } },
          },
        });
        if (byId) {
          if (byId.profissionalId !== usuarioId) {
            throw new RowValidationError('Paciente não pertence a este usuário');
          }
          if (!byId.usuarioId) {
            throw new RowValidationError('Paciente sem cadastro de usuário vinculado');
          }
          if (byId.usuario?.email.trim().toLowerCase() !== email) {
            throw new RowValidationError('E-mail não corresponde ao paciente identificado pelo ID');
          }
          const emailOwner = await prisma.usuario.findFirst({
            where: { email: { equals: email, mode: 'insensitive' }, id: { not: byId.usuarioId } },
            select: { id: true },
          });
          if (emailOwner) throw new RowValidationError('E-mail já cadastrado no LuPsic');

          await prisma.$transaction([
            prisma.usuario.update({ where: { id: byId.usuarioId }, data: { nome, email } }),
            prisma.paciente.update({ where: { id: byId.id }, data: { idade } }),
          ]);
          summary.updated += 1;
          continue;
        }
      }

      const ownedByEmail = await prisma.paciente.findFirst({
        where: {
          profissionalId: usuarioId,
          usuario: { email: { equals: email, mode: 'insensitive' } },
        },
        select: { id: true, usuarioId: true },
      });

      if (ownedByEmail) {
        if (!ownedByEmail.usuarioId) {
          throw new RowValidationError('Paciente sem cadastro de usuário vinculado');
        }
        const emailOwner = await prisma.usuario.findFirst({
          where: { email: { equals: email, mode: 'insensitive' }, id: { not: ownedByEmail.usuarioId } },
          select: { id: true },
        });
        if (emailOwner) throw new RowValidationError('E-mail já cadastrado no LuPsic');
        await prisma.$transaction([
          prisma.usuario.update({ where: { id: ownedByEmail.usuarioId }, data: { nome, email } }),
          prisma.paciente.update({ where: { id: ownedByEmail.id }, data: { idade } }),
        ]);
        summary.updated += 1;
        continue;
      }

      const emailOwner = await prisma.usuario.findFirst({
        where: { email: { equals: email, mode: 'insensitive' } },
        select: { id: true },
      });
      if (emailOwner) throw new RowValidationError('E-mail já cadastrado no LuPsic');

      await pacienteService.criarPaciente({ nome, email, idade }, usuarioId);
      summary.created += 1;
    } catch (error) {
      pushError(summary, rowNumber, asErrorMessage(error));
    }
  }

  return summary;
}

interface OwnedPaciente {
  id: number;
  nome: string;
  email: string;
}

interface SalaResolved {
  id: number;
  nome: string;
  numeroDaSala: number;
}

function findPacienteForRow(
  record: Record<string, unknown>,
  pacientes: OwnedPaciente[],
): OwnedPaciente {
  const pacienteIdText = fieldText(record, 'pacienteId', 20);
  if (pacienteIdText) {
    const pacienteId = parsePositiveInt(pacienteIdText, 'ID do paciente');
    const found = pacientes.find((paciente) => paciente.id === pacienteId);
    if (!found) throw new RowValidationError('Paciente não encontrado para este usuário');
    return found;
  }

  const emailText = fieldText(record, 'pacienteEmail', 254).toLowerCase();
  if (emailText) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailText)) {
      throw new RowValidationError('E-mail do paciente inválido');
    }
    const found = pacientes.filter((paciente) => paciente.email.toLowerCase() === emailText);
    if (found.length === 0) throw new RowValidationError('Paciente não encontrado para este usuário');
    if (found.length > 1) throw new RowValidationError('Paciente ambíguo; informe o ID do paciente');
    return found[0];
  }

  const nameText = fieldText(record, 'paciente', 200).toLowerCase();
  if (nameText) {
    const found = pacientes.filter((paciente) => paciente.nome.trim().toLowerCase() === nameText);
    if (found.length === 0) throw new RowValidationError('Paciente não encontrado para este usuário');
    if (found.length > 1) throw new RowValidationError('Paciente ambíguo; informe o e-mail ou ID do paciente');
    return found[0];
  }

  throw new RowValidationError('Paciente não informado');
}

function findSalaForRow(record: Record<string, unknown>, salas: SalaResolved[]): SalaResolved {
  const numeroText = fieldText(record, 'salaNumero', 10);
  if (numeroText) {
    const numero = parsePositiveInt(numeroText, 'Número da sala');
    const found = salas.find((sala) => sala.numeroDaSala === numero);
    if (!found) throw new RowValidationError('Sala não encontrada');
    return found;
  }

  const nome = fieldText(record, 'sala', 120);
  if (nome) {
    const lowered = nome.toLowerCase();
    let found = salas.find((sala) => sala.nome.trim().toLowerCase() === lowered);
    if (!found && /^\d+$/.test(nome)) {
      const numero = Number(nome);
      found = salas.find((sala) => sala.numeroDaSala === numero);
    }
    if (!found) throw new RowValidationError('Sala não encontrada');
    return found;
  }

  throw new RowValidationError('Sala não informada');
}

async function importAgendamentos(
  usuarioId: number,
  rows: unknown[],
): Promise<PlanilhaImportSummary> {
  const summary = emptySummary();
  if (rows.length === 0) return summary;

  const usuario = await prisma.usuario.findUnique({
    where: { id: usuarioId },
    select: { email: true },
  });
  const userEmail = (usuario?.email ?? '').trim().toLowerCase();

  const pacientesRows = await prisma.paciente.findMany({
    where: { profissionalId: usuarioId },
    select: { id: true, usuario: { select: { nome: true, email: true } } },
  });
  const ownedPacientes: OwnedPaciente[] = pacientesRows.map((paciente) => ({
    id: paciente.id,
    nome: paciente.usuario?.nome ?? '',
    email: paciente.usuario?.email ?? '',
  }));
  const salasRows = await prisma.sala.findMany({
    select: { id: true, nome: true, numeroDaSala: true },
  });
  const salas: SalaResolved[] = salasRows.map((sala) => ({
    id: sala.id,
    nome: sala.nome,
    numeroDaSala: sala.numeroDaSala,
  }));

  for (let index = 0; index < rows.length; index += 1) {
    const rowNumber = index + 1;
    const record = asRecord(rows[index]);
    if (!record) {
      pushError(summary, rowNumber, 'Linha inválida');
      continue;
    }

    try {
      const profissionalEmail = fieldText(record, 'profissionalEmail', 254).toLowerCase();
      if (profissionalEmail && (!userEmail || profissionalEmail !== userEmail)) {
        throw new RowValidationError('profissionalEmail não corresponde ao usuário autenticado');
      }

      const sheetId = parsePositiveInt(fieldText(record, 'id', 20), 'ID');
      const paciente = findPacienteForRow(record, ownedPacientes);
      const sala = findSalaForRow(record, salas);

      const inicio = parseDateTime(fieldText(record, 'dataHoraInicio', 50), 'Data/hora de início');
      const fimText = fieldText(record, 'dataHoraFim', 50);
      const fim = fimText
        ? parseDateTime(fimText, 'Data/hora de fim')
        : new Date(inicio.getTime() + 60 * 60 * 1000);
      if (fim.getTime() <= inicio.getTime()) {
        throw new RowValidationError('Data/hora de fim deve ser posterior ao início');
      }

      const statusText = fieldText(record, 'status', 20).toUpperCase() || 'PENDENTE';
      if (!ALLOWED_STATUS.includes(statusText as StatusAgendamento)) {
        throw new RowValidationError('Status inválido');
      }
      const status = statusText as StatusAgendamento;
      const observacao = fieldText(record, 'observacao', 2000) || null;

      let existingId: number | null = null;
      if (sheetId !== null) {
        const byId = await prisma.agendamento.findUnique({
          where: { id: sheetId },
          select: { id: true, usuarioId: true, pacienteId: true },
        });
        if (byId) {
          if (byId.usuarioId !== usuarioId) {
            throw new RowValidationError('Agendamento não pertence a este usuário');
          }
          if (byId.pacienteId !== paciente.id) {
            throw new RowValidationError('ID do agendamento não corresponde ao paciente informado');
          }
          existingId = byId.id;
        }
      }
      if (existingId === null) {
        const natural = await prisma.agendamento.findFirst({
          where: { usuarioId, pacienteId: paciente.id, dataHoraInicio: inicio },
          select: { id: true },
        });
        if (natural) existingId = natural.id;
      }

      const data = {
        pacienteId: paciente.id,
        salaId: sala.id,
        dataHoraInicio: inicio,
        dataHoraFim: fim,
        status,
        observacao,
      };

      if (existingId !== null) {
        await prisma.agendamento.update({ where: { id: existingId }, data });
        summary.updated += 1;
      } else {
        await prisma.agendamento.create({ data: { ...data, usuarioId } });
        summary.created += 1;
      }
    } catch (error) {
      pushError(summary, rowNumber, asErrorMessage(error));
    }
  }

  return summary;
}

export async function confirmSpreadsheetImport(
  usuarioId: number,
  payload: unknown,
): Promise<PlanilhaConfirmResult> {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    throw new PlanilhaError('Dados de importação inválidos', 400, 'INVALID_IMPORT');
  }
  const body = payload as { pacientes?: unknown; agendamentos?: unknown; senha?: unknown };

  if (
    (body.pacientes !== undefined && !Array.isArray(body.pacientes)) ||
    (body.agendamentos !== undefined && !Array.isArray(body.agendamentos))
  ) {
    throw new PlanilhaError('Dados de importação inválidos', 400, 'INVALID_IMPORT');
  }

  const pacientesRows = (body.pacientes as unknown[] | undefined) ?? [];
  const agendamentosRows = (body.agendamentos as unknown[] | undefined) ?? [];
  if (pacientesRows.length === 0 && agendamentosRows.length === 0) {
    throw new PlanilhaError('Nenhum dado para importar', 400, 'EMPTY_IMPORT');
  }
  if (typeof body.senha !== 'string' || !body.senha) {
    throw new PlanilhaError('Informe sua senha atual para confirmar a importação', 400, 'PASSWORD_REQUIRED');
  }
  if (pacientesRows.length > CONFIRM_MAX_ROWS || agendamentosRows.length > CONFIRM_MAX_ROWS) {
    throw new PlanilhaError(
      `A importação aceita até ${CONFIRM_MAX_ROWS} linhas por conjunto de dados`,
      400,
      'IMPORT_LIMIT_EXCEEDED',
    );
  }

  const usuario = await prisma.usuario.findUnique({ where: { id: usuarioId }, select: { senha: true } });
  if (!usuario || !(await bcrypt.compare(body.senha, usuario.senha))) {
    throw new PlanilhaError('Senha atual incorreta', 401, 'INVALID_PASSWORD');
  }

  const pacientes = await importPacientes(usuarioId, pacientesRows);
  const agendamentos = await importAgendamentos(usuarioId, agendamentosRows);

  return { ok: true, pacientes, agendamentos };
}

export const PLANILHA_PREVIEW_LIMIT = PREVIEW_MAX_ROWS;
export const PLANILHA_CONFIRM_LIMIT = CONFIRM_MAX_ROWS;
export const PLANILHA_FIELDS = PLANILHA_DATASET_FIELDS;
