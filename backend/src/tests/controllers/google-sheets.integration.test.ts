import axios, { type AxiosRequestConfig } from 'axios';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import app from '../../app';
import prisma from '../../lib/prisma';
import { decryptGoogleToken } from '../../integracoes/google-sheets.crypto';

const TS = Date.now();
jest.setTimeout(30000);
const EMAIL_PROF = `gs_prof_${TS}@lupsitest.com`;
const EMAIL_FUNC = `gs_func_${TS}@lupsitest.com`;
const EMAIL_PAC_A = `gs_pac_a_${TS}@lupsitest.com`;
const EMAIL_PAC_B = `gs_pac_b_${TS}@lupsitest.com`;
const SENHA = 'Senha@Test1!';
const CLIENT_ID = 'test-google-client-id';
const CLIENT_SECRET = 'test-google-client-secret';
const REDIRECT_URI = 'http://localhost:3000/integracoes/google-sheets/oauth/callback';
const FRONTEND_URL = 'http://localhost:5173';

let profId = 0;
let funcId = 0;
let pacUserAId = 0;
let pacUserBId = 0;
let pacienteAId = 0;
let pacienteBId = 0;

let tokenProf = '';
let tokenFunc = '';

const sheetStore = new Map<string, unknown[][]>();

const mockState = {
  invalidGrantTokens: new Set<string>(),
  missingScopeTokens: new Set<string>(),
  failValuesGetOnce: new Map<string, number>(),
  metadataErrors: new Map<string, number>(),
  metadataScopeErrors: new Set<string>(),
  calls: [] as Array<{ method: string; url: string; data?: unknown }>,
};

function axiosError(status: number, data: unknown, headers: Record<string, string> = {}) {
  return Object.assign(new Error(`mock ${status}`), {
    isAxiosError: true,
    response: { status, data, headers },
    config: {},
    toJSON: () => ({}),
  });
}

function columnIndex(letters: string): number {
  return letters.split('').reduce((total, char) => total * 26 + char.charCodeAt(0) - 64, 0) - 1;
}

function parseTitle(range: string): string | null {
  const decoded = decodeURIComponent(range);
  const match = decoded.match(/^'((?:[^']|'')+)'!/);
  return match ? match[1].replace(/''/g, "'") : null;
}

function parseSheetRange(range: string) {
  const decoded = decodeURIComponent(range);
  const match = decoded.match(/^'((?:[^']|'')+)'!([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/);
  if (!match) return null;
  return {
    title: match[1].replace(/''/g, "'"),
    startCol: columnIndex(match[2]),
    startRow: Number(match[3]) - 1,
    endCol: columnIndex(match[4] ?? match[2]),
    endRow: Number((match[5] ?? match[3])) - 1,
  };
}

function ensureRow(rows: unknown[][], rowIndex: number) {
  while (rows.length <= rowIndex) rows.push([]);
}

function setCell(rows: unknown[][], rowIndex: number, colIndex: number, value: unknown) {
  ensureRow(rows, rowIndex);
  while (rows[rowIndex].length <= colIndex) rows[rowIndex].push('');
  rows[rowIndex][colIndex] = value;
}

function readRows(spreadsheetId: string, title: string): unknown[][] {
  return sheetStore.get(`${spreadsheetId}:${title}`) ?? [];
}

function setupGoogleMocks() {
  const metadata: Record<string, { title: string; sheets: Array<{ sheetId: number; title: string; index: number }> }> = {
    'sheet-a': {
      title: 'Planilha A',
      sheets: [
        { sheetId: 111, title: 'Pacientes', index: 0 },
        { sheetId: 112, title: 'Agenda', index: 1 },
      ],
    },
    'sheet-b': {
      title: 'Planilha B',
      sheets: [
        { sheetId: 211, title: 'Pacientes', index: 0 },
        { sheetId: 212, title: 'Agenda', index: 1 },
      ],
    },
  };

  const postSpy = jest.spyOn(axios, 'post').mockImplementation(async (url: string, data?: unknown, config?: unknown) => {
    mockState.calls.push({ method: 'POST', url, data });
    void config;

    if (url === 'https://oauth2.googleapis.com/token') {
      const params = new URLSearchParams(String(data));
      const grantType = params.get('grant_type');
      if (grantType === 'authorization_code') {
        const code = params.get('code');
        if (code === 'code-a') {
          return {
            data: {
              access_token: 'access-code-a',
              refresh_token: 'refresh-a-RAW',
              expires_in: 3600,
              id_token: 'id-token-a',
              scope: 'openid email https://www.googleapis.com/auth/drive.file',
            },
          };
        }
        if (code === 'code-b') {
          return {
            data: {
              access_token: 'access-code-b',
              refresh_token: 'refresh-b-RAW',
              expires_in: 3600,
              id_token: 'id-token-b',
              scope: 'openid email https://www.googleapis.com/auth/drive.file',
            },
          };
        }
        if (code === 'code-no-scope') {
          return {
            data: {
              access_token: 'access-code-no-scope',
              refresh_token: 'refresh-no-scope-RAW',
              expires_in: 3600,
              id_token: 'id-token-no-scope',
              scope: 'openid email',
            },
          };
        }
        throw axiosError(400, { error: 'invalid_grant' });
      }

      if (grantType === 'refresh_token') {
        const refreshToken = params.get('refresh_token') ?? '';
        if (mockState.invalidGrantTokens.has(refreshToken)) {
          throw axiosError(400, { error: 'invalid_grant' });
        }
        if (mockState.missingScopeTokens.has(refreshToken)) {
          return {
            data: {
              access_token: `access-limited-${refreshToken}`,
              expires_in: 3600,
              scope: 'openid email',
            },
          };
        }
        return {
          data: {
            access_token: `access-refreshed-${refreshToken}`,
            expires_in: 3600,
            scope: 'openid email https://www.googleapis.com/auth/drive.file',
          },
        };
      }
      throw axiosError(400, { error: 'unsupported_grant_type' });
    }

    if (url === 'https://oauth2.googleapis.com/revoke') {
      return { data: {} };
    }

    if (url.endsWith('/values:batchUpdate')) {
      const match = url.match(/\/spreadsheets\/([^/]+)\/values:batchUpdate$/);
      const spreadsheetId = match ? match[1] : '';
      const body = data as { data?: Array<{ range: string; values: unknown[][] }> };
      for (const entry of body.data ?? []) {
        const parsed = parseSheetRange(entry.range);
        if (!parsed) throw axiosError(400, { error: { message: 'Unable to parse range' } });
        const key = `${spreadsheetId}:${parsed.title}`;
        if (!sheetStore.has(key)) sheetStore.set(key, []);
        const rows = sheetStore.get(key) as unknown[][];
        for (let r = parsed.startRow; r <= parsed.endRow; r += 1) {
          const valuesRow = entry.values[r - parsed.startRow] ?? [];
          const lastColumn = Math.max(parsed.endCol, parsed.startCol + valuesRow.length - 1);
          for (let c = parsed.startCol; c <= lastColumn; c += 1) {
            setCell(rows, r, c, valuesRow[c - parsed.startCol] ?? '');
          }
        }
      }
      return { data: {} };
    }

    const appendMatch = url.match(/\/spreadsheets\/([^/]+)\/values\/(.+):append$/);
    if (appendMatch) {
      const spreadsheetId = appendMatch[1];
      const title = parseTitle(appendMatch[2]);
      const body = data as { values?: unknown[][] };
      const key = `${spreadsheetId}:${title}`;
      if (!sheetStore.has(key)) sheetStore.set(key, []);
      const rows = sheetStore.get(key) as unknown[][];
      for (const row of body.values ?? []) rows.push([...row]);
      return { data: { updates: { updatedRows: (body.values ?? []).length } } };
    }

    throw axiosError(500, { error: { message: 'unexpected post' } });
  });

  const getSpy = jest.spyOn(axios, 'get').mockImplementation(async (url: string, config?: AxiosRequestConfig) => {
    mockState.calls.push({ method: 'GET', url, data: config?.params });

    if (url === 'https://oauth2.googleapis.com/tokeninfo') {
      const idToken = config?.params?.id_token;
      if (idToken === 'id-token-a') {
        return {
          data: {
            aud: CLIENT_ID,
            iss: 'accounts.google.com',
            exp: Math.floor(Date.now() / 1000) + 3600,
            email: 'conta-a@gmail.com',
            email_verified: 'true',
            sub: 'google-sub-a',
          },
        };
      }
      if (idToken === 'id-token-b') {
        return {
          data: {
            aud: CLIENT_ID,
            iss: 'https://accounts.google.com',
            exp: Math.floor(Date.now() / 1000) + 3600,
            email: 'conta-b@gmail.com',
            email_verified: true,
            sub: 'google-sub-b',
          },
        };
      }
      throw axiosError(400, { error: 'invalid_token' });
    }

    if (url.startsWith('https://sheets.googleapis.com/v4/spreadsheets/')) {
      const valuesMatch = url.match(/\/spreadsheets\/([^/]+)\/values\/(.+)$/);
      if (valuesMatch) {
        const spreadsheetId = valuesMatch[1];
        const title = parseTitle(valuesMatch[2]);
        if (!title) throw axiosError(400, { error: { message: 'Unable to parse range' } });
        const key = `${spreadsheetId}:${title}`;
        const remaining = mockState.failValuesGetOnce.get(key) ?? 0;
        if (remaining > 0) {
          mockState.failValuesGetOnce.set(key, remaining - 1);
          throw axiosError(429, { error: { message: 'quota exceeded' } }, { 'retry-after': '0' });
        }
        if (!metadata[spreadsheetId]) throw axiosError(404, { error: { message: 'not found' } });
        const rows = readRows(spreadsheetId, title);
        return { data: rows.length > 0 ? { values: JSON.parse(JSON.stringify(rows)) } : {} };
      }

      const metaMatch = url.match(/\/spreadsheets\/([^/]+)$/);
      if (metaMatch) {
        const spreadsheetId = metaMatch[1];
        if (mockState.metadataScopeErrors.has(spreadsheetId)) {
          throw axiosError(403, {
            error: {
              code: 403,
              message: 'Request had insufficient authentication scopes.',
              status: 'PERMISSION_DENIED',
              details: [{ reason: 'ACCESS_TOKEN_SCOPE_INSUFFICIENT' }],
            },
          });
        }
        const forcedError = mockState.metadataErrors.get(spreadsheetId);
        if (forcedError) {
          throw axiosError(forcedError, { error: { message: forcedError === 403 ? 'forbidden' : 'not found' } });
        }
        const info = metadata[spreadsheetId];
        if (!info) throw axiosError(404, { error: { message: 'not found' } });
        return {
          data: {
            properties: { title: info.title },
            sheets: info.sheets.map((sheet) => ({ properties: sheet })),
          },
        };
      }
    }

    throw axiosError(500, { error: { message: 'unexpected get' } });
  });

  return { postSpy, getSpy };
}

function authHeader(userId: number, role: 'PROFISSIONAL' | 'FUNCIONARIO' | 'MASTER' | 'PACIENTE' = 'PROFISSIONAL') {
  const token = jwt.sign({ id: userId, email: `user${userId}@test.com`, role }, process.env.JWT_SECRET as string, {
    expiresIn: '15m',
  });
  return `Bearer ${token}`;
}

async function startOAuthAndGetState(bearer: string): Promise<string> {
  const response = await request(app)
    .get('/integracoes/google-sheets/oauth/iniciar')
    .set('Authorization', bearer);
  expect(response.status).toBe(302);
  const location = new URL(response.headers.location as string);
  return location.searchParams.get('state') as string;
}

describe('Integração Google Sheets OAuth', () => {
  let postSpy: jest.SpyInstance;
  let getSpy: jest.SpyInstance;

  beforeAll(async () => {
    process.env.GOOGLE_CLIENT_ID = CLIENT_ID;
    process.env.GOOGLE_CLIENT_SECRET = CLIENT_SECRET;
    process.env.GOOGLE_REDIRECT_URI = REDIRECT_URI;
    process.env.GOOGLE_PICKER_API_KEY = 'picker-api-key-test';
    process.env.GOOGLE_PICKER_APP_ID = '123456789';
    process.env.GOOGLE_TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 5).toString('base64');
    process.env.FRONTEND_URL = FRONTEND_URL;

    const hash = await bcrypt.hash(SENHA, 10);
    const prof = await prisma.usuario.create({
      data: { nome: 'Prof Google Sheets', username: `GSPROF${TS}`, email: EMAIL_PROF, senha: hash, role: 'PROFISSIONAL' },
    });
    profId = prof.id;
    const func = await prisma.usuario.create({
      data: { nome: 'Func Google Sheets', username: `GSFUNC${TS}`, email: EMAIL_FUNC, senha: hash, role: 'FUNCIONARIO' },
    });
    funcId = func.id;

    const pacUserA = await prisma.usuario.create({
      data: { nome: 'Paciente A', username: `GSPACA${TS}`, email: EMAIL_PAC_A, senha: hash, role: 'PACIENTE' },
    });
    pacUserAId = pacUserA.id;
    const pacUserB = await prisma.usuario.create({
      data: { nome: 'Paciente B', username: `GSPACB${TS}`, email: EMAIL_PAC_B, senha: hash, role: 'PACIENTE' },
    });
    pacUserBId = pacUserB.id;

    const pacienteA = await prisma.paciente.create({
      data: { idade: 31, usuarioId: pacUserAId, profissionalId: profId },
    });
    pacienteAId = pacienteA.id;
    const pacienteB = await prisma.paciente.create({
      data: { idade: 42, usuarioId: pacUserBId, profissionalId: funcId },
    });
    pacienteBId = pacienteB.id;

    await prisma.sessao.create({
      data: { dataHoraInicio: new Date('2026-12-10T10:00:00.000Z'), status: 'REALIZADA', usuarioId: profId, pacienteId: pacienteAId },
    });
    await prisma.sessao.create({
      data: { dataHoraInicio: new Date('2026-12-11T11:00:00.000Z'), status: 'REALIZADA', usuarioId: funcId, pacienteId: pacienteBId },
    });

    tokenProf = authHeader(profId, 'PROFISSIONAL');
    tokenFunc = authHeader(funcId, 'FUNCIONARIO');
    const mocks = setupGoogleMocks();
    postSpy = mocks.postSpy;
    getSpy = mocks.getSpy;
  });

  beforeEach(() => {
    mockState.calls.length = 0;
    mockState.invalidGrantTokens.clear();
    mockState.missingScopeTokens.clear();
    mockState.failValuesGetOnce.clear();
    mockState.metadataErrors.clear();
    mockState.metadataScopeErrors.clear();
  });

  afterAll(async () => {
    postSpy.mockRestore();
    getSpy.mockRestore();

    await prisma.sessao.deleteMany({ where: { usuarioId: { in: [profId, funcId] } } });
    await prisma.paciente.deleteMany({ where: { profissionalId: { in: [profId, funcId] } } });
    await prisma.usuario.deleteMany({
      where: { id: { in: [profId, funcId, pacUserAId, pacUserBId].filter(Boolean) } },
    });
  });

  it('bloqueia perfis não autorizados e libera profissionais/funcionários', async () => {
    const master = await request(app)
      .get('/integracoes/google-sheets')
      .set('Authorization', authHeader(999999, 'MASTER'));
    expect(master.status).toBe(403);
    expect(master.body.code).toBe('FORBIDDEN_ROLE');

    const paciente = await request(app)
      .get('/integracoes/google-sheets')
      .set('Authorization', authHeader(999999, 'PACIENTE'));
    expect(paciente.status).toBe(403);

    const prof = await request(app)
      .get('/integracoes/google-sheets')
      .set('Authorization', tokenProf);
    expect(prof.status).toBe(200);
    expect(prof.body.connected).toBe(false);
    expect(prof.body.picker).toEqual({ apiKey: 'picker-api-key-test', appId: '123456789' });

    const func = await request(app)
      .get('/integracoes/google-sheets')
      .set('Authorization', tokenFunc);
    expect(func.status).toBe(200);
  });

  it('inicia OAuth com state seguro, escopos mínimos e acesso offline', async () => {
    const response = await request(app)
      .get('/integracoes/google-sheets/oauth/iniciar')
      .set('Authorization', tokenProf);

    expect(response.status).toBe(302);
    const location = new URL(response.headers.location as string);
    expect(location.origin).toBe('https://accounts.google.com');
    expect(location.searchParams.get('client_id')).toBe(CLIENT_ID);
    expect(location.searchParams.get('redirect_uri')).toBe(REDIRECT_URI);
    expect(location.searchParams.get('access_type')).toBe('offline');
    expect(location.searchParams.get('prompt')).toBe('consent');
    expect(location.searchParams.get('scope')).toBe('openid email https://www.googleapis.com/auth/drive.file');
    expect(location.searchParams.get('state')).toMatch(/^[A-Za-z0-9_-]{20,}$/);

    const stored = await prisma.googleSheetsOAuthState.findFirst({ where: { usuarioId: profId }, orderBy: { createdAt: 'desc' } });
    expect(stored).toBeTruthy();
    expect(stored?.stateHash).not.toBe(location.searchParams.get('state'));

    const jsonResponse = await request(app)
      .get('/integracoes/google-sheets/oauth/iniciar?format=json')
      .set('Authorization', tokenProf);
    expect(jsonResponse.status).toBe(200);
    expect(new URL(jsonResponse.body.url).origin).toBe('https://accounts.google.com');
    expect(new URL(jsonResponse.body.url).searchParams.get('state')).toBeTruthy();
  });

  it('rejeita OAuth sem o escopo drive.file e não salva a conexão', async () => {
    const state = await startOAuthAndGetState(tokenProf);

    const callback = await request(app)
      .get('/integracoes/google-sheets/oauth/callback')
      .query({ code: 'code-no-scope', state });

    expect(callback.status).toBe(302);
    expect(callback.headers.location).toBe(
      `${FRONTEND_URL}/integracoes?googleSheets=error&code=MISSING_REQUIRED_SCOPE`,
    );
    const connection = await prisma.googleSheetsConnection.findUnique({ where: { usuarioId: profId } });
    expect(connection).toBeNull();
  });

  it('conclui OAuth, criptografa refresh token, consome state uma vez e isola usuários', async () => {
    const stateProf = await startOAuthAndGetState(tokenProf);
    const stateFunc = await startOAuthAndGetState(tokenFunc);

    const callbackProf = await request(app)
      .get('/integracoes/google-sheets/oauth/callback')
      .query({ code: 'code-a', state: stateProf });
    expect(callbackProf.status).toBe(302);
    expect(callbackProf.headers.location).toBe(`${FRONTEND_URL}/integracoes?googleSheets=connected`);

    const replay = await request(app)
      .get('/integracoes/google-sheets/oauth/callback')
      .query({ code: 'code-a', state: stateProf });
    expect(replay.status).toBe(302);
    expect(replay.headers.location).toContain('code=INVALID_OAUTH_STATE');

    const connectionProf = await prisma.googleSheetsConnection.findUnique({ where: { usuarioId: profId } });
    expect(connectionProf?.status).toBe('CONNECTED');
    expect(connectionProf?.googleEmail).toBe('conta-a@gmail.com');
    expect(connectionProf?.refreshTokenEncrypted).toBeTruthy();
    expect(connectionProf?.refreshTokenEncrypted).not.toContain('refresh-a-RAW');
    expect(decryptGoogleToken(connectionProf?.refreshTokenEncrypted as string)).toBe('refresh-a-RAW');

    const callbackFunc = await request(app)
      .get('/integracoes/google-sheets/oauth/callback')
      .query({ code: 'code-b', state: stateFunc });
    expect(callbackFunc.status).toBe(302);
    expect(callbackFunc.headers.location).toBe(`${FRONTEND_URL}/integracoes?googleSheets=connected`);

    const connectionFunc = await prisma.googleSheetsConnection.findUnique({ where: { usuarioId: funcId } });
    expect(connectionFunc?.googleEmail).toBe('conta-b@gmail.com');
    expect(decryptGoogleToken(connectionFunc?.refreshTokenEncrypted as string)).toBe('refresh-b-RAW');
  });

  it('fornece token curto do Picker apenas para a conexão do próprio usuário', async () => {
    const response = await request(app)
      .post('/integracoes/google-sheets/picker-token')
      .set('Authorization', tokenProf);
    expect(response.status).toBe(200);
    expect(response.body.accessToken).toBe('access-refreshed-refresh-a-RAW');
    expect(response.body.refreshToken).toBeUndefined();

    const unconnected = await request(app)
      .post('/integracoes/google-sheets/picker-token')
      .set('Authorization', authHeader(888888, 'PROFISSIONAL'));
    expect(unconnected.status).toBe(404);
    expect(unconnected.body.code).toBe('NOT_CONNECTED');
  });

  it('seleciona planilhas diferentes e valida abas/configuração', async () => {
    const selectA = await request(app)
      .post('/integracoes/google-sheets/planilha')
      .set('Authorization', tokenProf)
      .send({ spreadsheetId: 'sheet-a' });
    expect(selectA.status).toBe(200);
    expect(selectA.body.spreadsheetName).toBe('Planilha A');
    expect(selectA.body.tabs).toHaveLength(2);

    const selectB = await request(app)
      .post('/integracoes/google-sheets/planilha')
      .set('Authorization', tokenFunc)
      .send({ spreadsheetId: 'sheet-b' });
    expect(selectB.status).toBe(200);
    expect(selectB.body.spreadsheetName).toBe('Planilha B');

    const duplicateTab = await request(app)
      .put('/integracoes/google-sheets/configuracao')
      .set('Authorization', tokenProf)
      .send({
        enabled: true,
        config: {
          pacientes: { enabled: true, sheetId: 111, fields: ['id', 'nome'] },
          agenda: { enabled: true, sheetId: 111, fields: ['id', 'status'] },
        },
      });
    expect(duplicateTab.status).toBe(400);
    expect(duplicateTab.body.code).toBe('DUPLICATE_TAB');

    const missingId = await request(app)
      .put('/integracoes/google-sheets/configuracao')
      .set('Authorization', tokenProf)
      .send({
        enabled: true,
        config: {
          pacientes: { enabled: true, sheetId: 111, fields: ['nome'] },
          agenda: { enabled: false, sheetId: null, fields: ['id'] },
        },
      });
    expect(missingId.status).toBe(400);
    expect(missingId.body.code).toBe('INVALID_CONFIG');

    const saveA = await request(app)
      .put('/integracoes/google-sheets/configuracao')
      .set('Authorization', tokenProf)
      .send({
        enabled: true,
        config: {
          pacientes: { enabled: true, sheetId: 111, fields: ['id', 'nome', 'email', 'idade'] },
          agenda: { enabled: true, sheetId: 112, fields: ['id', 'paciente', 'status'] },
        },
      });
    expect(saveA.status).toBe(200);
    expect(saveA.body.config.pacientes.sheetName).toBe('Pacientes');
    expect(saveA.body.config.agenda.sheetName).toBe('Agenda');

    const saveB = await request(app)
      .put('/integracoes/google-sheets/configuracao')
      .set('Authorization', tokenFunc)
      .send({
        enabled: true,
        config: {
          pacientes: { enabled: true, sheetId: 211, fields: ['id', 'nome', 'idade'] },
          agenda: { enabled: false, sheetId: null, fields: ['id', 'status'] },
        },
      });
    expect(saveB.status).toBe(200);

    const statusA = await request(app).get('/integracoes/google-sheets').set('Authorization', tokenProf);
    const statusB = await request(app).get('/integracoes/google-sheets').set('Authorization', tokenFunc);
    expect(statusA.body.spreadsheetName).toBe('Planilha A');
    expect(statusB.body.spreadsheetName).toBe('Planilha B');
    expect(JSON.stringify(statusA.body)).not.toContain('refresh-a-RAW');
  });

  it('sincroniza dados independentes por usuário e evita duplicidade', async () => {
    const firstSyncA = await request(app)
      .post('/integracoes/google-sheets/sincronizar')
      .set('Authorization', tokenProf);
    expect(firstSyncA.status).toBe(200);
    expect(firstSyncA.body.datasets.pacientes.inserted).toBe(1);
    expect(firstSyncA.body.datasets.agenda.inserted).toBe(1);

    const sheetPatientsA = readRows('sheet-a', 'Pacientes');
    expect(sheetPatientsA[0]).toEqual(['id', 'nome', 'email', 'idade']);
    expect(sheetPatientsA).toHaveLength(2);
    expect(sheetPatientsA[1][1]).toBe('Paciente A');

    const sheetAgendaA = readRows('sheet-a', 'Agenda');
    expect(sheetAgendaA[0]).toEqual(['id', 'paciente', 'status']);
    expect(sheetAgendaA[1][1]).toBe('Paciente A');

    const syncB = await request(app)
      .post('/integracoes/google-sheets/sincronizar')
      .set('Authorization', tokenFunc);
    expect(syncB.status).toBe(200);
    expect(syncB.body.datasets.pacientes.inserted).toBe(1);
    expect(syncB.body.datasets.agenda).toBeUndefined();

    const sheetPatientsB = readRows('sheet-b', 'Pacientes');
    expect(sheetPatientsB[0]).toEqual(['id', 'nome', 'idade']);
    expect(sheetPatientsB[1][1]).toBe('Paciente B');
    expect(JSON.stringify(sheetPatientsB)).not.toContain('Paciente A');
    expect(JSON.stringify(sheetPatientsA)).not.toContain('Paciente B');

    await prisma.usuario.update({ where: { id: pacUserAId }, data: { nome: 'Paciente A Atualizado' } });
    const secondSyncA = await request(app)
      .post('/integracoes/google-sheets/sincronizar')
      .set('Authorization', tokenProf);
    expect(secondSyncA.status).toBe(200);
    expect(secondSyncA.body.datasets.pacientes.inserted).toBe(0);
    expect(secondSyncA.body.datasets.pacientes.updated).toBe(1);
    expect(readRows('sheet-a', 'Pacientes')).toHaveLength(2);
    expect(readRows('sheet-a', 'Pacientes')[1][1]).toBe('Paciente A Atualizado');
  });

  it('renova tokens automaticamente usando o refresh token de cada usuário', async () => {
    mockState.calls.length = 0;
    const response = await request(app)
      .post('/integracoes/google-sheets/sincronizar')
      .set('Authorization', tokenProf);
    expect(response.status).toBe(200);

    const refreshCall = mockState.calls.find(
      (call) => call.method === 'POST' && call.url === 'https://oauth2.googleapis.com/token'
        && String(call.data).includes('grant_type=refresh_token'),
    );
    expect(refreshCall).toBeTruthy();
    expect(String(refreshCall?.data)).toContain('refresh_token=refresh-a-RAW');
  });

  it('trata falha de autorização sem afetar outro usuário', async () => {
    mockState.invalidGrantTokens.add('refresh-b-RAW');
    const failed = await request(app)
      .post('/integracoes/google-sheets/sincronizar')
      .set('Authorization', tokenFunc);
    expect(failed.status).toBe(409);
    expect(failed.body.code).toBe('REAUTH_REQUIRED');

    const connectionB = await prisma.googleSheetsConnection.findUnique({ where: { usuarioId: funcId } });
    expect(connectionB?.status).toBe('ERROR');

    const statusB = await request(app).get('/integracoes/google-sheets').set('Authorization', tokenFunc);
    expect(statusB.body.needsReconnect).toBe(true);

    const syncA = await request(app)
      .post('/integracoes/google-sheets/sincronizar')
      .set('Authorization', tokenProf);
    expect(syncA.status).toBe(200);

    mockState.invalidGrantTokens.clear();
  });

  it('detecta token existente sem drive.file no refresh e exige reconexão', async () => {
    mockState.missingScopeTokens.add('refresh-a-RAW');
    const response = await request(app)
      .post('/integracoes/google-sheets/picker-token')
      .set('Authorization', tokenProf);

    expect(response.status).toBe(409);
    expect(response.body.code).toBe('REAUTH_REQUIRED');
    expect(response.body.error).toMatch(/reconecte/i);

    const connection = await prisma.googleSheetsConnection.findUnique({ where: { usuarioId: profId } });
    expect(connection?.status).toBe('ERROR');

    await prisma.googleSheetsConnection.update({
      where: { usuarioId: profId },
      data: { status: 'CONNECTED', lastSyncError: null },
    });
  });

  it('informa planilha excluída/sem permissão e aba inválida', async () => {
    mockState.metadataErrors.set('sheet-deleted', 404);
    const deleted = await request(app)
      .post('/integracoes/google-sheets/planilha')
      .set('Authorization', tokenProf)
      .send({ spreadsheetId: 'sheet-deleted' });
    expect(deleted.status).toBe(404);
    expect(deleted.body.code).toBe('SPREADSHEET_NOT_FOUND');

    mockState.metadataErrors.set('sheet-a', 403);
    const forbidden = await request(app)
      .post('/integracoes/google-sheets/testar')
      .set('Authorization', tokenProf);
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.code).toBe('GOOGLE_PERMISSION_DENIED');
    mockState.metadataErrors.clear();
  });

  it('mapeia 403 de escopo insuficiente da Sheets API para reconexão', async () => {
    mockState.metadataScopeErrors.add('sheet-a');
    const response = await request(app)
      .post('/integracoes/google-sheets/testar')
      .set('Authorization', tokenProf);

    expect(response.status).toBe(409);
    expect(response.body.code).toBe('REAUTH_REQUIRED');
    expect(response.body.error).toMatch(/reconecte/i);

    const connection = await prisma.googleSheetsConnection.findUnique({ where: { usuarioId: profId } });
    expect(connection?.status).toBe('ERROR');

    mockState.metadataScopeErrors.clear();
    await prisma.googleSheetsConnection.update({
      where: { usuarioId: profId },
      data: { status: 'CONNECTED', lastSyncError: null },
    });
  });

  it('repete falhas temporárias (429) com segurança e sem duplicar linhas', async () => {
    mockState.failValuesGetOnce.set('sheet-a:Pacientes', 1);
    const response = await request(app)
      .post('/integracoes/google-sheets/sincronizar')
      .set('Authorization', tokenProf);
    expect(response.status).toBe(200);
    expect(readRows('sheet-a', 'Pacientes')).toHaveLength(2);
  }, 15000);

  it('impede sincronizações duplicadas simultâneas', async () => {
    await prisma.googleSheetsConnection.update({
      where: { usuarioId: profId },
      data: { syncLockedUntil: new Date(Date.now() + 60_000) },
    });
    const response = await request(app)
      .post('/integracoes/google-sheets/sincronizar')
      .set('Authorization', tokenProf);
    expect(response.status).toBe(409);
    expect(response.body.code).toBe('SYNC_IN_PROGRESS');
    await prisma.googleSheetsConnection.update({
      where: { usuarioId: profId },
      data: { syncLockedUntil: null },
    });
  });

  it('mantém histórico isolado por usuário e sem dados sensíveis', async () => {
    const historyA = await request(app)
      .get('/integracoes/google-sheets/historico?limit=50')
      .set('Authorization', tokenProf);
    expect(historyA.status).toBe(200);
    expect(historyA.body.length).toBeGreaterThan(0);
    expect(JSON.stringify(historyA.body)).not.toContain('refresh-a-RAW');
    expect(JSON.stringify(historyA.body)).not.toContain('access-refreshed');

    const historyB = await request(app)
      .get('/integracoes/google-sheets/historico?limit=50')
      .set('Authorization', tokenFunc);
    expect(historyB.status).toBe(200);
    const idsA = new Set(historyA.body.map((item: { id: string }) => item.id));
    expect(historyB.body.every((item: { id: string }) => !idsA.has(item.id))).toBe(true);
  });

  it('desconecta, revoga token, limpa credenciais/configuração e preserva planilha/histórico', async () => {
    const beforeLogs = await prisma.googleSheetsSyncLog.count({ where: { usuarioId: profId } });
    mockState.calls.length = 0;

    const response = await request(app)
      .delete('/integracoes/google-sheets/conexao')
      .set('Authorization', tokenProf);
    expect(response.status).toBe(200);

    const connection = await prisma.googleSheetsConnection.findUnique({ where: { usuarioId: profId } });
    expect(connection?.status).toBe('DISCONNECTED');
    expect(connection?.refreshTokenEncrypted).toBeNull();
    expect(connection?.googleEmail).toBeNull();
    expect(connection?.spreadsheetId).toBeNull();
    expect(connection?.config).toBeNull();
    expect(connection?.enabled).toBe(false);

    const revokeCall = mockState.calls.find((call) => call.method === 'POST' && call.url === 'https://oauth2.googleapis.com/revoke');
    expect(revokeCall).toBeTruthy();
    expect(String(revokeCall?.data)).toContain('refresh-a-RAW');

    const afterLogs = await prisma.googleSheetsSyncLog.count({ where: { usuarioId: profId } });
    expect(afterLogs).toBe(beforeLogs);
    expect(readRows('sheet-a', 'Pacientes')).toHaveLength(2);

    const status = await request(app).get('/integracoes/google-sheets').set('Authorization', tokenProf);
    expect(status.body.connected).toBe(false);

    const syncAfter = await request(app)
      .post('/integracoes/google-sheets/sincronizar')
      .set('Authorization', tokenProf);
    expect(syncAfter.status).toBe(404);
    expect(syncAfter.body.code).toBe('NOT_CONNECTED');
  });
});
