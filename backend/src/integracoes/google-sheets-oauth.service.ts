import { Prisma, type GoogleSheetsConnection } from '@prisma/client';
import prisma from '../lib/prisma';
import {
  decryptGoogleToken,
  encryptGoogleToken,
  generateOAuthState,
  hashOAuthState,
} from './google-sheets.crypto';
import {
  appendSheetValues,
  batchUpdateSheetValues,
  buildGoogleAuthUrl,
  exchangeGoogleCode,
  fetchSheetValues,
  fetchSpreadsheetMetadata,
  getPickerConfig,
  refreshGoogleAccessToken,
  revokeGoogleToken,
  verifyGoogleIdToken,
  type GoogleSpreadsheetMetadata,
} from './google-sheets.google-api';
import {
  DATASET_FIELDS,
  GoogleSheetsError,
  GOOGLE_SHEETS_DATASETS,
  assertSpreadsheetId,
  hasRequiredGoogleSheetsScope,
  normalizeSyncConfig,
  type GoogleSheetsDataset,
  type GoogleSheetsDatasetConfig,
  type GoogleSheetsSyncConfig,
} from './google-sheets.types';

const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;
const SYNC_LOCK_MS = 2 * 60 * 1000;
const SYNC_MAX_ATTEMPTS = 3;
const SYNC_MAX_RECORDS = 5000;
const SYNC_BATCH_SIZE = 200;
const RETRY_BASE_MS = 300;

function getFrontendUrl(): string {
  return (process.env.FRONTEND_URL?.trim() || 'http://localhost:5173').replace(/\/+$/, '');
}

export function buildOAuthReturnUrl(params: { connected?: boolean; code?: string }): string {
  const search = new URLSearchParams();
  if (params.connected) {
    search.set('googleSheets', 'connected');
  } else {
    search.set('googleSheets', 'error');
    if (params.code) search.set('code', params.code);
  }
  return `${getFrontendUrl()}/integracoes?${search.toString()}`;
}

function sanitizeMessage(message: string): string {
  return message.replace(/[\r\n\t]+/g, ' ').slice(0, 300);
}

function asGoogleSheetsError(error: unknown): GoogleSheetsError {
  if (error instanceof GoogleSheetsError) return error;
  return new GoogleSheetsError('Erro interno na integração Google Sheets', 500, 'INTERNAL_ERROR');
}

export async function getConnectionStatus(usuarioId: number) {
  const connection = await prisma.googleSheetsConnection.findUnique({ where: { usuarioId } });
  const picker = getPickerConfig();

  if (!connection) {
    return {
      connected: false,
      needsReconnect: false,
      googleEmail: null,
      spreadsheetId: null,
      spreadsheetName: null,
      config: null,
      enabled: false,
      status: 'DISCONNECTED' as const,
      lastSyncAt: null,
      lastSyncStatus: null,
      lastSyncError: null,
      updatedAt: null,
      picker,
    };
  }

  const connected =
    connection.status !== 'DISCONNECTED' &&
    Boolean(connection.refreshTokenEncrypted) &&
    Boolean(connection.googleEmail);

  return {
    connected,
    needsReconnect: connection.status === 'ERROR',
    googleEmail: connection.googleEmail,
    spreadsheetId: connection.spreadsheetId,
    spreadsheetName: connection.spreadsheetName,
    config: connection.config,
    enabled: connection.enabled,
    status: connection.status,
    lastSyncAt: connection.lastSyncAt,
    lastSyncStatus: connection.lastSyncStatus,
    lastSyncError: connection.lastSyncError,
    updatedAt: connection.updatedAt,
    picker,
  };
}

export async function startGoogleOAuth(usuarioId: number, tenantId: string): Promise<string> {
  const state = generateOAuthState();
  const now = new Date();
  await prisma.googleSheetsOAuthState.deleteMany({
    where: { OR: [{ expiresAt: { lt: now } }, { consumedAt: { not: null } }] },
  });
  await prisma.googleSheetsOAuthState.create({
    data: {
      stateHash: hashOAuthState(state),
      usuarioId,
      tenantId,
      expiresAt: new Date(now.getTime() + OAUTH_STATE_TTL_MS),
    },
  });
  return buildGoogleAuthUrl(state);
}

async function consumeOAuthState(
  state: string,
): Promise<{ usuarioId: number; tenantId: string }> {
  if (!state) {
    throw new GoogleSheetsError('Estado OAuth ausente', 400, 'INVALID_OAUTH_STATE');
  }

  const stateHash = hashOAuthState(state);
  const now = new Date();
  const stored = await prisma.googleSheetsOAuthState.findUnique({ where: { stateHash } });
  if (!stored || stored.consumedAt || stored.expiresAt <= now) {
    throw new GoogleSheetsError('Estado OAuth inválido ou expirado', 400, 'INVALID_OAUTH_STATE');
  }

  const consumed = await prisma.googleSheetsOAuthState.updateMany({
    where: { id: stored.id, consumedAt: null, expiresAt: { gt: now } },
    data: { consumedAt: now },
  });
  if (consumed.count !== 1) {
    throw new GoogleSheetsError('Estado OAuth inválido ou expirado', 400, 'INVALID_OAUTH_STATE');
  }

  return { usuarioId: stored.usuarioId, tenantId: stored.tenantId };
}

export async function completeGoogleOAuth(input: { code: string; state: string }) {
  const { usuarioId, tenantId } = await consumeOAuthState(input.state);
  if (!input.code) {
    throw new GoogleSheetsError('Código de autorização ausente', 400, 'INVALID_OAUTH_CODE');
  }

  const usuario = await prisma.usuario.findUnique({
    where: { id: usuarioId },
    select: { role: true },
  });
  if (!usuario || (usuario.role !== 'PROFISSIONAL' && usuario.role !== 'FUNCIONARIO')) {
    throw new GoogleSheetsError(
      'Apenas profissionais e funcionários podem usar esta integração',
      403,
      'FORBIDDEN_ROLE',
    );
  }

  const tokens = await exchangeGoogleCode(input.code);
  if (!hasRequiredGoogleSheetsScope(tokens.scope)) {
    throw new GoogleSheetsError(
      'A conta Google não concedeu permissão de acesso ao Google Drive. Reconecte sua conta e autorize o acesso.',
      400,
      'MISSING_REQUIRED_SCOPE',
    );
  }
  if (!tokens.idToken) {
    throw new GoogleSheetsError('Conta Google não identificada', 400, 'INVALID_GOOGLE_ACCOUNT');
  }
  const account = await verifyGoogleIdToken(tokens.idToken);
  const existing = await prisma.googleSheetsConnection.findUnique({ where: { usuarioId } });

  let encryptedRefreshToken: string;
  if (tokens.refreshToken) {
    encryptedRefreshToken = encryptGoogleToken(tokens.refreshToken);
  } else if (
    existing?.refreshTokenEncrypted &&
    existing.googleSub === account.sub &&
    existing.googleEmail === account.email
  ) {
    encryptedRefreshToken = existing.refreshTokenEncrypted;
  } else {
    throw new GoogleSheetsError(
      'O Google não retornou o token de acesso offline. Revogue o acesso anterior no Google e conecte novamente.',
      400,
      'MISSING_REFRESH_TOKEN',
    );
  }

  const sameAccount = existing?.googleSub === account.sub;
  if (existing?.refreshTokenEncrypted && !sameAccount) {
    try {
      await revokeGoogleToken(decryptGoogleToken(existing.refreshTokenEncrypted));
    } catch {
      // A conexão antiga é substituída mesmo que a revogação remota falhe.
    }
  }

  const baseData = {
    tenantId: tenantId || 'default',
    googleEmail: account.email,
    googleSub: account.sub,
    refreshTokenEncrypted: encryptedRefreshToken,
    status: 'CONNECTED' as const,
    lastSyncError: null,
    syncLockedUntil: null,
  };

  if (existing) {
    await prisma.googleSheetsConnection.update({
      where: { id: existing.id },
      data: sameAccount
        ? baseData
        : {
            ...baseData,
            spreadsheetId: null,
            spreadsheetName: null,
            config: Prisma.DbNull,
            enabled: false,
            lastSyncAt: null,
            lastSyncStatus: null,
          },
    });
  } else {
    await prisma.googleSheetsConnection.create({
      data: { usuarioId, ...baseData },
    });
  }

  return getConnectionStatus(usuarioId);
}

export async function disconnectGoogle(usuarioId: number): Promise<void> {
  const connection = await prisma.googleSheetsConnection.findUnique({ where: { usuarioId } });
  if (!connection) return;

  if (connection.refreshTokenEncrypted) {
    try {
      await revokeGoogleToken(decryptGoogleToken(connection.refreshTokenEncrypted));
    } catch {
      // A remoção local deve prosseguir mesmo sem revogação remota.
    }
  }

  await prisma.$transaction([
    prisma.googleSheetsConnection.update({
      where: { id: connection.id },
      data: {
        status: 'DISCONNECTED',
        googleEmail: null,
        googleSub: null,
        refreshTokenEncrypted: null,
        spreadsheetId: null,
        spreadsheetName: null,
        config: Prisma.DbNull,
        enabled: false,
        lastSyncError: null,
        lastSyncStatus: null,
        syncLockedUntil: null,
      },
    }),
    prisma.googleSheetsOAuthState.deleteMany({ where: { usuarioId } }),
  ]);
}

async function requireOwnedConnection(usuarioId: number): Promise<GoogleSheetsConnection> {
  const connection = await prisma.googleSheetsConnection.findUnique({ where: { usuarioId } });
  if (!connection || connection.status === 'DISCONNECTED') {
    throw new GoogleSheetsError('Conta Google não conectada', 404, 'NOT_CONNECTED');
  }
  if (!connection.refreshTokenEncrypted) {
    throw new GoogleSheetsError('Autorização Google expirada. Reconecte sua conta.', 409, 'REAUTH_REQUIRED');
  }
  return connection;
}

async function markConnectionError(connectionId: string, message: string): Promise<void> {
  await prisma.googleSheetsConnection.update({
    where: { id: connectionId },
    data: { status: 'ERROR', lastSyncError: sanitizeMessage(message) },
  });
}

async function getConnectionAccessToken(
  connection: GoogleSheetsConnection,
): Promise<{ accessToken: string; expiresIn: number }> {
  if (!connection.refreshTokenEncrypted) {
    throw new GoogleSheetsError('Autorização Google expirada. Reconecte sua conta.', 409, 'REAUTH_REQUIRED');
  }

  try {
    const refreshToken = decryptGoogleToken(connection.refreshTokenEncrypted);
    const tokens = await refreshGoogleAccessToken(refreshToken);
    if (tokens.scope && !hasRequiredGoogleSheetsScope(tokens.scope)) {
      throw new GoogleSheetsError(
        'Sua conexão Google não concedeu acesso às planilhas. Reconecte sua conta e autorize o acesso ao Google Drive.',
        409,
        'REAUTH_REQUIRED',
      );
    }
    return { accessToken: tokens.accessToken, expiresIn: tokens.expiresIn };
  } catch (error) {
    const normalized = asGoogleSheetsError(error);
    if (normalized.code === 'REAUTH_REQUIRED') {
      await markConnectionError(connection.id, normalized.message);
    }
    throw normalized;
  }
}

async function getAccessTokenForConnection(connection: GoogleSheetsConnection): Promise<string> {
  return (await getConnectionAccessToken(connection)).accessToken;
}

export async function getValidGoogleAccessToken(usuarioId: number): Promise<string> {
  const connection = await requireOwnedConnection(usuarioId);
  if (connection.status !== 'CONNECTED') {
    throw new GoogleSheetsError('Autorização Google expirada. Reconecte sua conta.', 409, 'REAUTH_REQUIRED');
  }
  return getAccessTokenForConnection(connection);
}

export async function createPickerToken(usuarioId: number): Promise<{ accessToken: string; expiresIn: number }> {
  const connection = await requireOwnedConnection(usuarioId);
  if (connection.status !== 'CONNECTED') {
    throw new GoogleSheetsError('Autorização Google expirada. Reconecte sua conta.', 409, 'REAUTH_REQUIRED');
  }
  return getConnectionAccessToken(connection);
}

export async function selectSpreadsheet(usuarioId: number, rawSpreadsheetId: unknown) {
  const spreadsheetId = assertSpreadsheetId(rawSpreadsheetId);
  const connection = await requireOwnedConnection(usuarioId);
  if (connection.status !== 'CONNECTED') {
    throw new GoogleSheetsError('Autorização Google expirada. Reconecte sua conta.', 409, 'REAUTH_REQUIRED');
  }

  const accessToken = await getAccessTokenForConnection(connection);
  const metadata = await fetchSpreadsheetMetadata(accessToken, spreadsheetId);
  const changedSpreadsheet = connection.spreadsheetId !== spreadsheetId;

  await prisma.googleSheetsConnection.update({
    where: { id: connection.id },
    data: {
      spreadsheetId,
      spreadsheetName: metadata.spreadsheetName,
      ...(changedSpreadsheet
        ? { config: Prisma.DbNull, enabled: false, lastSyncError: null }
        : { lastSyncError: null }),
    },
  });

  return {
    spreadsheetId,
    spreadsheetName: metadata.spreadsheetName,
    tabs: metadata.tabs,
  };
}

export async function getSpreadsheetTabs(usuarioId: number) {
  const connection = await requireOwnedConnection(usuarioId);
  if (connection.status !== 'CONNECTED') {
    throw new GoogleSheetsError('Autorização Google expirada. Reconecte sua conta.', 409, 'REAUTH_REQUIRED');
  }
  if (!connection.spreadsheetId) {
    throw new GoogleSheetsError('Selecione uma planilha primeiro', 400, 'NO_SPREADSHEET');
  }

  const accessToken = await getAccessTokenForConnection(connection);
  const metadata = await fetchSpreadsheetMetadata(accessToken, connection.spreadsheetId);
  await prisma.googleSheetsConnection.update({
    where: { id: connection.id },
    data: { spreadsheetName: metadata.spreadsheetName },
  });

  return {
    spreadsheetId: connection.spreadsheetId,
    spreadsheetName: metadata.spreadsheetName,
    tabs: metadata.tabs,
  };
}

export async function saveConfiguration(usuarioId: number, payload: unknown) {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    throw new GoogleSheetsError('Configuração inválida', 400, 'INVALID_CONFIG');
  }
  const body = payload as { enabled?: unknown; config?: unknown };
  if (typeof body.enabled !== 'boolean') {
    throw new GoogleSheetsError('Configuração inválida', 400, 'INVALID_CONFIG');
  }

  const connection = await requireOwnedConnection(usuarioId);
  if (connection.status !== 'CONNECTED') {
    throw new GoogleSheetsError('Autorização Google expirada. Reconecte sua conta.', 409, 'REAUTH_REQUIRED');
  }
  if (!connection.spreadsheetId) {
    throw new GoogleSheetsError('Selecione uma planilha primeiro', 400, 'NO_SPREADSHEET');
  }

  const accessToken = await getAccessTokenForConnection(connection);
  const metadata = await fetchSpreadsheetMetadata(accessToken, connection.spreadsheetId);
  const config = normalizeSyncConfig(body.config, metadata.tabs);

  if (body.enabled && !GOOGLE_SHEETS_DATASETS.some((dataset) => config[dataset].enabled)) {
    throw new GoogleSheetsError('Ative pelo menos um conjunto de dados para sincronizar', 400, 'INVALID_CONFIG');
  }

  await prisma.googleSheetsConnection.update({
    where: { id: connection.id },
    data: {
      config: config as unknown as Prisma.InputJsonValue,
      enabled: body.enabled,
      spreadsheetName: metadata.spreadsheetName,
      lastSyncError: null,
    },
  });

  return getConnectionStatus(usuarioId);
}

export async function testConnection(usuarioId: number) {
  const connection = await requireOwnedConnection(usuarioId);
  if (connection.status !== 'CONNECTED') {
    throw new GoogleSheetsError('Autorização Google expirada. Reconecte sua conta.', 409, 'REAUTH_REQUIRED');
  }

  try {
    const accessToken = await getAccessTokenForConnection(connection);
    let metadata: GoogleSpreadsheetMetadata | null = null;
    if (connection.spreadsheetId) {
      metadata = await fetchSpreadsheetMetadata(accessToken, connection.spreadsheetId);
      await prisma.googleSheetsConnection.update({
        where: { id: connection.id },
        data: { spreadsheetName: metadata.spreadsheetName },
      });
    }
    return {
      ok: true,
      googleEmail: connection.googleEmail,
      spreadsheetName: metadata?.spreadsheetName ?? connection.spreadsheetName,
      tabs: metadata?.tabs ?? [],
    };
  } catch (error) {
    const normalized = asGoogleSheetsError(error);
    await prisma.googleSheetsConnection.update({
      where: { id: connection.id },
      data: {
        ...(normalized.code === 'REAUTH_REQUIRED' ? { status: 'ERROR' as const } : {}),
        lastSyncError: sanitizeMessage(normalized.message),
      },
    });
    throw normalized;
  }
}

function columnLetter(index: number): string {
  let result = '';
  let current = index + 1;
  while (current > 0) {
    const remainder = (current - 1) % 26;
    result = String.fromCharCode(65 + remainder) + result;
    current = Math.floor((current - 1) / 26);
  }
  return result;
}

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

function toStringRows(rows: unknown[][]): string[][] {
  return rows.map((row) => row.map((cell) => (cell === null || cell === undefined ? '' : String(cell))));
}

function chunk<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }
  return chunks;
}

async function loadDatasetRows(
  dataset: GoogleSheetsDataset,
  usuarioId: number,
  fields: string[],
): Promise<Array<Record<string, unknown>>> {
  if (dataset === 'pacientes') {
    const pacientes = await prisma.paciente.findMany({
      where: { profissionalId: usuarioId },
      select: {
        id: true,
        idade: true,
        criadoEm: true,
        usuario: { select: { nome: true, email: true } },
      },
      orderBy: { id: 'asc' },
      take: SYNC_MAX_RECORDS,
    });

    return pacientes.map((paciente) => {
      const values: Record<string, unknown> = {
        id: paciente.id,
        nome: paciente.usuario?.nome ?? '',
        email: paciente.usuario?.email ?? '',
        idade: paciente.idade,
        criadoEm: paciente.criadoEm.toISOString(),
      };
      return Object.fromEntries(fields.map((field) => [field, values[field]]));
    });
  }

  const sessoes = await prisma.sessao.findMany({
    where: { usuarioId },
    select: {
      id: true,
      pacienteId: true,
      dataHoraInicio: true,
      status: true,
      paciente: { select: { usuario: { select: { nome: true } } } },
    },
    orderBy: { dataHoraInicio: 'asc' },
    take: SYNC_MAX_RECORDS,
  });

  return sessoes.map((sessao) => {
    const values: Record<string, unknown> = {
      id: sessao.id,
      pacienteId: sessao.pacienteId,
      paciente: sessao.paciente.usuario?.nome ?? '',
      dataHoraInicio: sessao.dataHoraInicio.toISOString(),
      status: sessao.status,
    };
    return Object.fromEntries(fields.map((field) => [field, values[field]]));
  });
}

async function syncDataset(
  accessToken: string,
  spreadsheetId: string,
  dataset: GoogleSheetsDataset,
  datasetConfig: GoogleSheetsDatasetConfig,
  usuarioId: number,
) {
  const allowedFields = DATASET_FIELDS[dataset] as readonly string[];
  const fields = datasetConfig.fields.filter((field) => allowedFields.includes(field));
  if (!fields.includes('id') || fields.length === 0) {
    throw new GoogleSheetsError('O campo id é obrigatório na configuração', 400, 'INVALID_CONFIG');
  }
  if (!datasetConfig.sheetName) {
    throw new GoogleSheetsError('Selecione uma aba de destino', 400, 'INVALID_CONFIG');
  }

  const records = await loadDatasetRows(dataset, usuarioId, fields);
  const quotedSheet = quoteSheetName(datasetConfig.sheetName);
  const existingRows = toStringRows(
    await fetchSheetValues(accessToken, spreadsheetId, `${quotedSheet}!A:ZZ`),
  );

  let header: string[];
  if (existingRows.length === 0) {
    header = [...fields];
  } else {
    header = [...existingRows[0]];
    if (!header.includes('id')) {
      throw new GoogleSheetsError(
        'A aba selecionada já contém dados sem a coluna id. Escolha uma aba vazia ou compatível.',
        409,
        'TAB_INCOMPATIBLE',
      );
    }
    for (const field of fields) {
      if (!header.includes(field)) header.push(field);
    }
  }

  const headerChanged = existingRows.length === 0 || header.length !== existingRows[0].length;
  const idColumn = header.indexOf('id');
  const columnByField = new Map(fields.map((field) => [field, header.indexOf(field)]));

  const rowById = new Map<string, number>();
  for (let index = 1; index < existingRows.length; index += 1) {
    const id = existingRows[index][idColumn] ?? '';
    if (id && !rowById.has(String(id))) {
      rowById.set(String(id), index + 1);
    }
  }

  const selectedColumns = [...new Set(fields.map((field) => columnByField.get(field) as number))]
    .sort((a, b) => a - b);
  const columnRuns: number[][] = [];
  for (const column of selectedColumns) {
    const lastRun = columnRuns[columnRuns.length - 1];
    if (lastRun && lastRun[lastRun.length - 1] === column - 1) {
      lastRun.push(column);
    } else {
      columnRuns.push([column]);
    }
  }

  const updates: Array<{ range: string; values: unknown[][] }> = [];
  const appendRows: unknown[][] = [];
  let updated = 0;

  for (const record of records) {
    const rowValuesByColumn = new Map<number, string | number>();
    for (const field of fields) {
      const column = columnByField.get(field) as number;
      rowValuesByColumn.set(column, sanitizeCellValue(record[field]));
    }

    const id = String(record.id);
    const existingRowNumber = rowById.get(id);
    if (existingRowNumber && existingRowNumber > 0) {
      for (const run of columnRuns) {
        const start = run[0];
        const end = run[run.length - 1];
        const runValues = run.map((column) => rowValuesByColumn.get(column) ?? '');
        updates.push({
          range: `${quotedSheet}!${columnLetter(start)}${existingRowNumber}:${columnLetter(end)}${existingRowNumber}`,
          values: [runValues],
        });
      }
      updated += 1;
    } else {
      const newRow = new Array(header.length).fill('');
      for (const field of fields) {
        const column = columnByField.get(field) as number;
        newRow[column] = rowValuesByColumn.get(column) ?? '';
      }
      appendRows.push(newRow);
      rowById.set(id, -1);
    }
  }

  if (headerChanged) {
    updates.unshift({ range: `${quotedSheet}!A1`, values: [header] });
  }

  const data = updates;
  for (const batch of chunk(data, SYNC_BATCH_SIZE)) {
    await batchUpdateSheetValues(accessToken, spreadsheetId, batch);
  }
  if (appendRows.length > 0) {
    await appendSheetValues(accessToken, spreadsheetId, `${quotedSheet}!A1`, appendRows);
  }

  return {
    inserted: appendRows.length,
    updated,
    total: records.length,
    fields,
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function retryTransient<T>(operation: () => Promise<T>): Promise<T> {
  let lastError: GoogleSheetsError | null = null;
  for (let attempt = 0; attempt < SYNC_MAX_ATTEMPTS; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      const normalized = asGoogleSheetsError(error);
      lastError = normalized;
      if (!normalized.transient || attempt === SYNC_MAX_ATTEMPTS - 1) {
        throw normalized;
      }
      const delay = Math.min(
        normalized.retryAfterMs ?? RETRY_BASE_MS * 2 ** attempt,
        5000,
      );
      await sleep(delay);
    }
  }
  throw lastError ?? new GoogleSheetsError('Falha ao sincronizar com Google Sheets', 502, 'GOOGLE_SHEETS_ERROR');
}

export async function synchronizeGoogleSheets(usuarioId: number, tenantId: string) {
  const connection = await prisma.googleSheetsConnection.findUnique({ where: { usuarioId } });
  if (!connection || connection.status === 'DISCONNECTED') {
    throw new GoogleSheetsError('Conta Google não conectada', 404, 'NOT_CONNECTED');
  }
  if (connection.status !== 'CONNECTED' || !connection.refreshTokenEncrypted) {
    throw new GoogleSheetsError('Autorização Google expirada. Reconecte sua conta.', 409, 'REAUTH_REQUIRED');
  }
  if (!connection.enabled) {
    throw new GoogleSheetsError('Ative a sincronização antes de executar', 409, 'SYNC_DISABLED');
  }
  if (!connection.spreadsheetId || !connection.config) {
    throw new GoogleSheetsError('Selecione a planilha e configure a sincronização', 409, 'CONFIG_INCOMPLETE');
  }

  const config = connection.config as unknown as GoogleSheetsSyncConfig;
  if (!config || typeof config !== 'object') {
    throw new GoogleSheetsError('Configuração de sincronização inválida', 409, 'CONFIG_INCOMPLETE');
  }

  const now = new Date();
  const lock = await prisma.googleSheetsConnection.updateMany({
    where: {
      id: connection.id,
      usuarioId,
      status: 'CONNECTED',
      enabled: true,
      OR: [{ syncLockedUntil: null }, { syncLockedUntil: { lt: now } }],
    },
    data: { syncLockedUntil: new Date(now.getTime() + SYNC_LOCK_MS) },
  });
  if (lock.count !== 1) {
    throw new GoogleSheetsError('Já existe uma sincronização em andamento para esta conta', 409, 'SYNC_IN_PROGRESS');
  }

  const startedAt = new Date();
  const log = await prisma.googleSheetsSyncLog.create({
    data: {
      connectionId: connection.id,
      usuarioId,
      tenantId,
      status: 'RUNNING',
      startedAt,
    },
  });

  try {
    const accessToken = await getAccessTokenForConnection(connection);
    const datasets = await retryTransient(async () => {
      const result: Record<string, Awaited<ReturnType<typeof syncDataset>>> = {};
      for (const dataset of GOOGLE_SHEETS_DATASETS) {
        const datasetConfig = config[dataset];
        if (!datasetConfig?.enabled) continue;
        result[dataset] = await syncDataset(
          accessToken,
          connection.spreadsheetId as string,
          dataset,
          datasetConfig,
          usuarioId,
        );
      }
      return result;
    });

    const finishedAt = new Date();
    await prisma.$transaction([
      prisma.googleSheetsConnection.update({
        where: { id: connection.id },
        data: {
          status: 'CONNECTED',
          lastSyncAt: finishedAt,
          lastSyncStatus: 'SUCCESS',
          lastSyncError: null,
          syncLockedUntil: null,
        },
      }),
      prisma.googleSheetsSyncLog.update({
        where: { id: log.id },
        data: {
          status: 'SUCCESS',
          datasets: datasets as unknown as Prisma.InputJsonValue,
          finishedAt,
          durationMs: finishedAt.getTime() - startedAt.getTime(),
        },
      }),
    ]);

    return {
      ok: true,
      logId: log.id,
      syncedAt: finishedAt.toISOString(),
      datasets,
    };
  } catch (error) {
    const normalized = asGoogleSheetsError(error);
    const finishedAt = new Date();
    const message = sanitizeMessage(normalized.message);

    await prisma.$transaction([
      prisma.googleSheetsConnection.update({
        where: { id: connection.id },
        data: {
          ...(normalized.code === 'REAUTH_REQUIRED' ? { status: 'ERROR' as const } : {}),
          lastSyncStatus: 'ERROR',
          lastSyncError: message,
          syncLockedUntil: null,
        },
      }),
      prisma.googleSheetsSyncLog.update({
        where: { id: log.id },
        data: {
          status: 'ERROR',
          errorCode: normalized.code,
          errorMessage: message,
          finishedAt,
          durationMs: finishedAt.getTime() - startedAt.getTime(),
        },
      }),
    ]);

    throw normalized;
  }
}

export async function getSyncHistory(usuarioId: number, rawLimit?: unknown) {
  const parsed = Number(rawLimit);
  const limit = Number.isInteger(parsed) && parsed > 0 ? Math.min(parsed, 50) : 20;
  const logs = await prisma.googleSheetsSyncLog.findMany({
    where: { usuarioId },
    orderBy: { startedAt: 'desc' },
    take: limit,
    select: {
      id: true,
      status: true,
      datasets: true,
      errorCode: true,
      errorMessage: true,
      startedAt: true,
      finishedAt: true,
      durationMs: true,
    },
  });
  return logs;
}

export function unsupportedRoleError() {
  return new GoogleSheetsError('Apenas profissionais e funcionários podem usar esta integração', 403, 'FORBIDDEN_ROLE');
}
