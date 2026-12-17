import axios from 'axios';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import app from '../../app';
import prisma from '../../lib/prisma';
import { encryptGoogleToken } from '../../integracoes/google-sheets.crypto';

jest.setTimeout(90000);

const TS = Date.now();
const PREFIX = `planilhas_${TS}_`;
const EMAIL_PROF_A = `${PREFIX}prof_a@lupsitest.com`;
const EMAIL_PROF_B = `${PREFIX}prof_b@lupsitest.com`;
const EMAIL_FUNC = `${PREFIX}func@lupsitest.com`;
const EMAIL_PAC_A = `${PREFIX}pac_a@lupsitest.com`;
const EMAIL_PAC_B = `${PREFIX}pac_b@lupsitest.com`;
const SENHA = 'Senha@Test1!';
const CLIENT_ID = 'planilhas-client-id';
const CLIENT_SECRET = 'planilhas-client-secret';
const REDIRECT_URI = 'http://localhost:3000/integracoes/google-sheets/oauth/callback';

const PACIENTE_HEADERS = ['id', 'nome', 'email', 'idade'];
const AGENDAMENTO_HEADERS = [
  'id',
  'pacienteId',
  'paciente',
  'pacienteEmail',
  'profissionalEmail',
  'sala',
  'salaNumero',
  'dataHoraInicio',
  'dataHoraFim',
  'status',
  'observacao',
];

interface FakeTab {
  sheetId: number;
  title: string;
  index: number;
  rows: unknown[][];
}

interface FakeSpreadsheet {
  id: string;
  title: string;
  tabs: FakeTab[];
}

const spreadsheets = new Map<string, FakeSpreadsheet>();
const clearCalls: Array<{ spreadsheetId: string; title: string; range: string }> = [];
let nextSheetId = 1000;
let nextSpreadsheetId = 1;

let ollamaReject = true;
let ollamaResponse = '';

let profAId = 0;
let profBId = 0;
let funcId = 0;
let pacUserAId = 0;
let pacUserBId = 0;
let pacienteAId = 0;
let pacienteBId = 0;
let salaAId = 0;
let salaBId = 0;
let salaAIdValue = 0;
let salaBIdValue = 0;
let agendamentoAId = 0;
let agendamentoBId = 0;
let salaANumero = 0;
let salaBNumero = 0;
let salaANome = '';
let salaBNome = '';
let tokenProfA = '';
let tokenProfB = '';
let tokenFunc = '';
let postSpy: jest.SpyInstance;
let getSpy: jest.SpyInstance;
const originalEnv = {
  PLANILHAS_AI_ENABLED: process.env.PLANILHAS_AI_ENABLED,
  OLLAMA_URL: process.env.OLLAMA_URL,
  GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID,
  GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET,
  GOOGLE_REDIRECT_URI: process.env.GOOGLE_REDIRECT_URI,
  GOOGLE_TOKEN_ENCRYPTION_KEY: process.env.GOOGLE_TOKEN_ENCRYPTION_KEY,
};

function axiosError(status: number, data: unknown) {
  return Object.assign(new Error(`mock ${status}`), {
    isAxiosError: true,
    response: { status, data, headers: {} },
    config: {},
    toJSON: () => ({}),
  });
}

function estimateSalaNumero(offset: number): number {
  return 1_000_000 + ((TS + offset * 7919) % 100_000);
}

function columnIndex(letters: string): number {
  return letters.split('').reduce((total, char) => total * 26 + char.charCodeAt(0) - 64, 0) - 1;
}

function quoteTitle(title: string): string {
  return title.replace(/'/g, "''");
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
    endRow: Number(match[5] ?? match[3]) - 1,
  };
}

function parseSheetTitle(range: string): string | null {
  const decoded = decodeURIComponent(range);
  const match = decoded.match(/^'((?:[^']|'')+)'!/);
  return match ? match[1].replace(/''/g, "'") : null;
}

function seedSpreadsheet(id: string, title: string, tabs: Record<string, unknown[][]>) {
  const entries = Object.entries(tabs);
  spreadsheets.set(id, {
    id,
    title,
    tabs: entries.map(([tabTitle, rows], index) => ({
      sheetId: nextSheetId++,
      title: tabTitle,
      index,
      rows: rows.map((row) => [...row]),
    })),
  });
}

function ensureRows(rows: unknown[][], rowIndex: number) {
  while (rows.length <= rowIndex) rows.push([]);
}

function setCell(rows: unknown[][], rowIndex: number, colIndex: number, value: unknown) {
  ensureRows(rows, rowIndex);
  while (rows[rowIndex].length <= colIndex) rows[rowIndex].push('');
  rows[rowIndex][colIndex] = value;
}

function metadataResponse(spreadsheet: FakeSpreadsheet) {
  return {
    data: {
      properties: { title: spreadsheet.title },
      sheets: spreadsheet.tabs.map((tab) => ({
        properties: { sheetId: tab.sheetId, title: tab.title, index: tab.index },
      })),
    },
  };
}

function setupGoogleMocks() {
  postSpy = jest.spyOn(axios, 'post').mockImplementation(async (url: string, data?: unknown) => {
    if (url === 'https://oauth2.googleapis.com/token') {
      const params = new URLSearchParams(String(data));
      if (params.get('grant_type') === 'refresh_token') {
        const refreshToken = params.get('refresh_token') ?? '';
        if (refreshToken === 'refresh-invalid') {
          throw axiosError(400, { error: 'invalid_grant' });
        }
        return {
          data: { access_token: `access-${refreshToken}`, expires_in: 3600 },
        };
      }
      throw axiosError(400, { error: 'unsupported_grant_type' });
    }

    if (url === 'http://ollama.mock/api/generate') {
      if (ollamaReject) throw axiosError(500, { error: 'ollama indisponivel' });
      return { data: { response: ollamaResponse } };
    }

    if (url === 'https://sheets.googleapis.com/v4/spreadsheets') {
      const body = data as {
        properties?: { title?: string };
        sheets?: Array<{ properties?: { title?: string } }>;
      };
      const id = `created-${nextSpreadsheetId++}`;
      const titles = (body.sheets ?? [{ properties: { title: 'Sheet1' } }])
        .map((sheet) => String(sheet.properties?.title ?? '').trim())
        .filter(Boolean);
      const spreadsheet: FakeSpreadsheet = {
        id,
        title: body.properties?.title ?? 'Planilha',
        tabs: titles.map((title, index) => ({
          sheetId: nextSheetId++,
          title,
          index,
          rows: [],
        })),
      };
      spreadsheets.set(id, spreadsheet);
      return {
        data: {
          spreadsheetId: id,
          spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${id}/edit`,
          properties: { title: spreadsheet.title },
          sheets: spreadsheet.tabs.map((tab) => ({
            properties: { sheetId: tab.sheetId, title: tab.title, index: tab.index },
          })),
        },
      };
    }

    const clearMatch = url.match(/\/spreadsheets\/([^/]+)\/values\/(.+):clear$/);
    if (clearMatch) {
      const spreadsheetId = decodeURIComponent(clearMatch[1]);
      const range = decodeURIComponent(clearMatch[2]);
      const title = parseSheetTitle(range);
      const spreadsheet = spreadsheets.get(spreadsheetId);
      const tab = title ? spreadsheet?.tabs.find((item) => item.title === title) : undefined;
      if (!spreadsheet || !tab) {
        throw axiosError(400, { error: { message: 'Unable to parse range' } });
      }
      clearCalls.push({ spreadsheetId, title: tab.title, range });
      if (/!A:ZZ$/i.test(range)) tab.rows = [];
      return { data: {} };
    }

    const valuesUpdateMatch = url.match(/\/spreadsheets\/([^/]+)\/values:batchUpdate$/);
    if (valuesUpdateMatch) {
      const spreadsheetId = decodeURIComponent(valuesUpdateMatch[1]);
      const spreadsheet = spreadsheets.get(spreadsheetId);
      if (!spreadsheet) throw axiosError(404, { error: { message: 'not found' } });
      const body = data as {
        data?: Array<{ range: string; values?: unknown[][] }>;
      };
      for (const entry of body.data ?? []) {
        const parsed = parseSheetRange(entry.range);
        if (!parsed) throw axiosError(400, { error: { message: 'Unable to parse range' } });
        const tab = spreadsheet.tabs.find((item) => item.title === parsed.title);
        if (!tab) throw axiosError(400, { error: { message: 'Unable to parse range' } });
        for (let rowOffset = 0; rowOffset < (entry.values?.length ?? 0); rowOffset += 1) {
          const valueRow = entry.values?.[rowOffset] ?? [];
          for (let colOffset = 0; colOffset < valueRow.length; colOffset += 1) {
            setCell(
              tab.rows,
              parsed.startRow + rowOffset,
              parsed.startCol + colOffset,
              valueRow[colOffset] ?? '',
            );
          }
        }
      }
      return { data: {} };
    }

    const addSheetMatch = url.match(/\/spreadsheets\/([^/]+):batchUpdate$/);
    if (addSheetMatch) {
      const spreadsheetId = decodeURIComponent(addSheetMatch[1]);
      const spreadsheet = spreadsheets.get(spreadsheetId);
      if (!spreadsheet) throw axiosError(404, { error: { message: 'not found' } });
      const body = data as {
        requests?: Array<{ addSheet?: { properties?: { title?: string } } }>;
      };
      for (const requestItem of body.requests ?? []) {
        const title = requestItem.addSheet?.properties?.title;
        if (!title) continue;
        if (spreadsheet.tabs.some((tab) => tab.title.toLowerCase() === title.toLowerCase())) {
          throw axiosError(400, { error: { message: 'A sheet with the name already exists' } });
        }
        spreadsheet.tabs.push({
          sheetId: nextSheetId++,
          title,
          index: spreadsheet.tabs.length,
          rows: [],
        });
      }
      return { data: { replies: [] } };
    }

    throw axiosError(500, { error: { message: `unexpected POST ${url}` } });
  });

  getSpy = jest.spyOn(axios, 'get').mockImplementation(async (url: string) => {
    if (url.startsWith('https://sheets.googleapis.com/v4/spreadsheets/')) {
      const valuesMatch = url.match(/\/spreadsheets\/([^/]+)\/values\/(.+)$/);
      if (valuesMatch) {
        const spreadsheetId = decodeURIComponent(valuesMatch[1]);
        const range = decodeURIComponent(valuesMatch[2]);
        const parsed = parseSheetRange(range);
        const spreadsheet = spreadsheets.get(spreadsheetId);
        const tab = parsed
          ? spreadsheet?.tabs.find((item) => item.title === parsed.title)
          : undefined;
        if (!spreadsheet || !parsed || !tab) {
          throw axiosError(400, { error: { message: 'Unable to parse range' } });
        }
        const lastRow = Math.min(parsed.endRow, tab.rows.length - 1);
        if (lastRow < parsed.startRow) return { data: {} };
        const values: unknown[][] = [];
        for (let r = parsed.startRow; r <= lastRow; r += 1) {
          const row = tab.rows[r] ?? [];
          const slice: unknown[] = [];
          for (let c = parsed.startCol; c <= parsed.endCol; c += 1) {
            slice.push(row[c] ?? '');
          }
          values.push(slice);
        }
        return { data: values.length > 0 ? { values } : {} };
      }

      const metaMatch = url.match(/\/spreadsheets\/([^/]+)$/);
      if (metaMatch) {
        const spreadsheetId = decodeURIComponent(metaMatch[1]);
        const spreadsheet = spreadsheets.get(spreadsheetId);
        if (!spreadsheet) throw axiosError(404, { error: { message: 'not found' } });
        return metadataResponse(spreadsheet);
      }
    }

    throw axiosError(500, { error: { message: `unexpected GET ${url}` } });
  });
}

function authHeader(
  userId: number,
  role: 'PROFISSIONAL' | 'FUNCIONARIO' | 'MASTER' | 'PACIENTE',
): string {
  const token = jwt.sign(
    { id: userId, email: `${PREFIX}${userId}@lupsitest.com`, role },
    process.env.JWT_SECRET as string,
    { expiresIn: '15m' },
  );
  return `Bearer ${token}`;
}

describe('Planilhas — API Google, importação, exportação e isolamento', () => {
  beforeAll(async () => {
    process.env.GOOGLE_CLIENT_ID = CLIENT_ID;
    process.env.GOOGLE_CLIENT_SECRET = CLIENT_SECRET;
    process.env.GOOGLE_REDIRECT_URI = REDIRECT_URI;
    process.env.GOOGLE_TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 11).toString('base64');
    process.env.OLLAMA_URL = 'http://ollama.mock';
    process.env.PLANILHAS_AI_ENABLED = 'false';

    const hash = await bcrypt.hash(SENHA, 10);
    const profA = await prisma.usuario.create({
      data: { nome: 'Prof Planilhas A', username: `PLANPROFA${TS}`, email: EMAIL_PROF_A, senha: hash, role: 'PROFISSIONAL' },
    });
    profAId = profA.id;
    const profB = await prisma.usuario.create({
      data: { nome: 'Prof Planilhas B', username: `PLANPROFB${TS}`, email: EMAIL_PROF_B, senha: hash, role: 'PROFISSIONAL' },
    });
    profBId = profB.id;
    const func = await prisma.usuario.create({
      data: { nome: 'Func Planilhas', username: `PLANFUNC${TS}`, email: EMAIL_FUNC, senha: hash, role: 'FUNCIONARIO' },
    });
    funcId = func.id;

    const pacUserA = await prisma.usuario.create({
      data: { nome: 'Paciente A', username: `PLANPACA${TS}`, email: EMAIL_PAC_A, senha: hash, role: 'PACIENTE' },
    });
    pacUserAId = pacUserA.id;
    const pacUserB = await prisma.usuario.create({
      data: { nome: 'Paciente B', username: `PLANPACB${TS}`, email: EMAIL_PAC_B, senha: hash, role: 'PACIENTE' },
    });
    pacUserBId = pacUserB.id;

    const pacienteA = await prisma.paciente.create({
      data: { idade: 30, usuarioId: pacUserAId, profissionalId: profAId },
    });
    pacienteAId = pacienteA.id;
    const pacienteB = await prisma.paciente.create({
      data: { idade: 40, usuarioId: pacUserBId, profissionalId: profBId },
    });
    pacienteBId = pacienteB.id;

    salaANumero = estimateSalaNumero(1);
    if (salaANumero === estimateSalaNumero(2)) salaANumero += 1;
    salaBNumero = estimateSalaNumero(2);
    salaAIdValue = 1_100_000_000 + (TS % 400_000_000);
    salaBIdValue = salaAIdValue + 1;
    salaANome = `Sala Planilha A ${TS}`;
    salaBNome = `Sala Planilha B ${TS}`;
    const salaA = await prisma.sala.create({
      data: { id: salaAIdValue, nome: salaANome, numeroDaSala: salaANumero },
    });
    salaAId = salaA.id;
    const salaB = await prisma.sala.create({
      data: { id: salaBIdValue, nome: salaBNome, numeroDaSala: salaBNumero },
    });
    salaBId = salaB.id;

    const agendamentoA = await prisma.agendamento.create({
      data: {
        dataHoraInicio: new Date('2026-12-15T10:00:00.000Z'),
        dataHoraFim: new Date('2026-12-15T11:00:00.000Z'),
        status: 'PENDENTE',
        observacao: 'Inicial',
        usuarioId: profAId,
        pacienteId: pacienteAId,
        salaId: salaAId,
      },
    });
    agendamentoAId = agendamentoA.id;
    const agendamentoB = await prisma.agendamento.create({
      data: {
        dataHoraInicio: new Date('2026-12-16T10:00:00.000Z'),
        dataHoraFim: new Date('2026-12-16T11:00:00.000Z'),
        status: 'PENDENTE',
        observacao: 'Inicial B',
        usuarioId: profBId,
        pacienteId: pacienteBId,
        salaId: salaBId,
      },
    });
    agendamentoBId = agendamentoB.id;

    await prisma.googleSheetsConnection.createMany({
      data: [
        {
          usuarioId: profAId,
          googleEmail: 'google-planilhas-a@test.com',
          googleSub: 'sub-planilhas-a',
          refreshTokenEncrypted: encryptGoogleToken('refresh-a'),
          status: 'CONNECTED',
        },
        {
          usuarioId: profBId,
          googleEmail: 'google-planilhas-b@test.com',
          googleSub: 'sub-planilhas-b',
          refreshTokenEncrypted: encryptGoogleToken('refresh-invalid'),
          status: 'CONNECTED',
        },
        {
          usuarioId: funcId,
          googleEmail: 'google-planilhas-func@test.com',
          googleSub: 'sub-planilhas-func',
          refreshTokenEncrypted: encryptGoogleToken('refresh-func'),
          status: 'CONNECTED',
        },
      ],
    });

    tokenProfA = authHeader(profAId, 'PROFISSIONAL');
    tokenProfB = authHeader(profBId, 'PROFISSIONAL');
    tokenFunc = authHeader(funcId, 'FUNCIONARIO');
    setupGoogleMocks();
  });

  beforeEach(() => {
    clearCalls.length = 0;
    ollamaReject = true;
    ollamaResponse = '';
    process.env.PLANILHAS_AI_ENABLED = 'false';
  });

  afterAll(async () => {
    postSpy?.mockRestore();
    getSpy?.mockRestore();

    const userIds = [profAId, profBId, funcId].filter(Boolean);
    await prisma.agendamento.deleteMany({ where: { usuarioId: { in: userIds } } });
    await prisma.paciente.deleteMany({ where: { profissionalId: { in: userIds } } });
    await prisma.googleSheetsConnection.deleteMany({ where: { usuarioId: { in: userIds } } });
    await prisma.sala.deleteMany({ where: { id: { in: [salaAId, salaBId].filter(Boolean) } } });
    await prisma.usuario.deleteMany({ where: { email: { startsWith: PREFIX } } });

    for (const [key, value] of Object.entries(originalEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it('protege as rotas por autenticação e papel', async () => {
    const semToken = await request(app).post('/planilhas/google').send({});
    expect(semToken.status).toBe(401);

    for (const role of ['MASTER', 'PACIENTE'] as const) {
      const response = await request(app)
        .post('/planilhas/google')
        .set('Authorization', authHeader(900000 + (role === 'MASTER' ? 1 : 2), role))
        .send({});
      expect(response.status).toBe(403);
      expect(response.body.code).toBe('FORBIDDEN_ROLE');
    }

    const semConexao = await request(app)
      .post('/planilhas/google')
      .set('Authorization', authHeader(900999, 'PROFISSIONAL'))
      .send({});
    expect(semConexao.status).toBe(404);
    expect(semConexao.body.code).toBe('NOT_CONNECTED');
  });

  it('cria planilha no Google Sheets com abas canônicas e cabeçalhos vazios', async () => {
    const response = await request(app)
      .post('/planilhas/google')
      .set('Authorization', tokenProfA)
      .send({ titulo: 'Planilha Nova' });

    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({
      source: 'create',
      spreadsheetName: 'Planilha Nova',
    });
    expect(response.body.spreadsheetId).toBeTruthy();
    expect(response.body.spreadsheetUrl).toContain(response.body.spreadsheetId);
    expect(response.body.sheets.map((sheet: { title: string }) => sheet.title)).toEqual([
      'Pacientes',
      'Agendamentos',
    ]);
    expect(response.body.sheets[0]).toMatchObject({
      dataset: 'pacientes',
      headers: PACIENTE_HEADERS,
      rows: [],
      rowCount: 0,
    });
    expect(response.body.sheets[1]).toMatchObject({
      dataset: 'agendamentos',
      headers: AGENDAMENTO_HEADERS,
      rows: [],
      rowCount: 0,
    });

    const created = spreadsheets.get(response.body.spreadsheetId);
    expect(created?.tabs.map((tab) => tab.title)).toEqual(['Pacientes', 'Agendamentos']);
    expect(created?.tabs.find((tab) => tab.title === 'Pacientes')?.rows[0]).toEqual(
      PACIENTE_HEADERS,
    );
    expect(created?.tabs.find((tab) => tab.title === 'Agendamentos')?.rows[0]).toEqual(
      AGENDAMENTO_HEADERS,
    );

    const funcionario = await request(app)
      .post('/planilhas/google')
      .set('Authorization', tokenFunc)
      .send({});
    expect(funcionario.status).toBe(201);
    expect(funcionario.body.spreadsheetName).toBe('LuPsic - Planilhas');
  });

  it('carrega abas do Google Sheets, mapeia cabeçalhos e mantém desconhecidas', async () => {
    seedSpreadsheet('sheet-import', 'Importação Google', {
      Pacientes: [
        ['ID', 'Nome', 'E-mail', 'Idade'],
        ['', 'Ana Preview', `${PREFIX}preview@lupsitest.com`, '29'],
      ],
      Agendamentos: [
        [
          'id',
          'pacienteEmail',
          'salaNumero',
          'dataHoraInicio',
          'dataHoraFim',
          'status',
          'observacao',
        ],
        [
          '',
          EMAIL_PAC_A,
          String(salaANumero),
          '2026-12-21T10:00:00.000Z',
          '2026-12-21T11:00:00.000Z',
          'PENDENTE',
          'Nota',
        ],
      ],
      Notas: [
        ['foo', 'bar'],
        ['1', '2'],
      ],
    });

    const response = await request(app)
      .post('/planilhas/importar/google')
      .set('Authorization', tokenProfA)
      .send({ spreadsheetId: 'sheet-import' });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      source: 'google',
      spreadsheetId: 'sheet-import',
      spreadsheetName: 'Importação Google',
    });
    expect(response.body.sheets).toHaveLength(3);

    const pacientes = response.body.sheets.find(
      (sheet: { title: string }) => sheet.title === 'Pacientes',
    );
    expect(pacientes).toMatchObject({
      dataset: 'pacientes',
      headers: PACIENTE_HEADERS,
      mapping: { id: 'ID', nome: 'Nome', email: 'E-mail', idade: 'Idade' },
      unmappedHeaders: [],
    });
    expect(pacientes.rows[0]).toEqual({
      id: '',
      nome: 'Ana Preview',
      email: `${PREFIX}preview@lupsitest.com`,
      idade: '29',
    });

    const agendamentos = response.body.sheets.find(
      (sheet: { title: string }) => sheet.title === 'Agendamentos',
    );
    expect(agendamentos.dataset).toBe('agendamentos');
    expect(agendamentos.headers).toEqual([
      'id',
      'pacienteEmail',
      'salaNumero',
      'dataHoraInicio',
      'dataHoraFim',
      'status',
      'observacao',
    ]);
    expect(agendamentos.rows[0]).toMatchObject({
      id: '',
      pacienteEmail: EMAIL_PAC_A,
      salaNumero: String(salaANumero),
      status: 'PENDENTE',
      observacao: 'Nota',
    });

    const notas = response.body.sheets.find((sheet: { title: string }) => sheet.title === 'Notas');
    expect(notas).toMatchObject({
      dataset: 'desconhecido',
      headers: ['foo', 'bar'],
      rawHeaders: ['foo', 'bar'],
      unmappedHeaders: ['foo', 'bar'],
    });
    expect(notas.rows).toEqual([{ foo: '1', bar: '2' }]);
  });

  it('usa IA para campo ambíguo e mantém importação quando Ollama falha ou responde lixo', async () => {
    seedSpreadsheet('sheet-ai', 'Mapeamento IA', {
      Pacientes: [
        ['Reg', 'Nome', 'E-mail', 'Idade'],
        ['', 'Bia', `${PREFIX}bia@lupsitest.com`, '33'],
      ],
      Misto: [
        ['Curioso', 'Outro'],
        ['a', 'b'],
      ],
    });
    process.env.PLANILHAS_AI_ENABLED = 'true';

    ollamaReject = false;
    ollamaResponse = JSON.stringify({
      dataset: 'pacientes',
      mapping: { id: 'Reg' },
    });

    const withAi = await request(app)
      .post('/planilhas/importar/google')
      .set('Authorization', tokenProfA)
      .send({ spreadsheetId: 'sheet-ai' });
    expect(withAi.status).toBe(200);

    const pacientes = withAi.body.sheets.find(
      (sheet: { title: string }) => sheet.title === 'Pacientes',
    );
    expect(pacientes.aiAssisted).toBe(true);
    expect(pacientes.mapping).toMatchObject({ id: 'Reg', nome: 'Nome', email: 'E-mail' });
    expect(pacientes.headers).toContain('id');
    expect(pacientes.rows[0]).toMatchObject({ id: '', nome: 'Bia', idade: '33' });

    const misto = withAi.body.sheets.find((sheet: { title: string }) => sheet.title === 'Misto');
    expect(misto.dataset).toBe('desconhecido');
    expect(misto.rawHeaders).toEqual(['Curioso', 'Outro']);

    ollamaReject = true;
    const fallbackError = await request(app)
      .post('/planilhas/importar/google')
      .set('Authorization', tokenProfA)
      .send({ spreadsheetId: 'sheet-ai' });
    expect(fallbackError.status).toBe(200);
    const pacientesFallback = fallbackError.body.sheets.find(
      (sheet: { title: string }) => sheet.title === 'Pacientes',
    );
    expect(pacientesFallback.aiAssisted).toBe(false);
    expect(pacientesFallback.mapping.id).toBeUndefined();
    expect(pacientesFallback.unmappedHeaders).toContain('Reg');
    expect(pacientesFallback.rows[0]).toMatchObject({ nome: 'Bia', idade: '33' });

    ollamaReject = false;
    ollamaResponse = 'isto não é json';
    const fallbackGarbage = await request(app)
      .post('/planilhas/importar/google')
      .set('Authorization', tokenProfA)
      .send({ spreadsheetId: 'sheet-ai' });
    expect(fallbackGarbage.status).toBe(200);
    expect(
      fallbackGarbage.body.sheets.find((sheet: { title: string }) => sheet.title === 'Pacientes')
        .dataset,
    ).toBe('pacientes');
  });

  it('exporta para planilha existente, limpa só abas gerenciadas e sanitiza fórmulas', async () => {
    seedSpreadsheet('sheet-export', 'Exportação Existente', {
      Pacientes: [['antigo'], ['lixo']],
      Agendamentos: [['antigo']],
      Outra: [['manter', 'intacto']],
    });

    const originalName = 'Paciente A';
    const formulaName = '=IMPORTXML("http://evil.example","//x")';
    const formulaObs = '@SUM(1,2)';
    await prisma.usuario.update({ where: { id: pacUserAId }, data: { nome: formulaName } });
    await prisma.agendamento.update({
      where: { id: agendamentoAId },
      data: { observacao: formulaObs },
    });

    try {
      const response = await request(app)
        .post('/planilhas/exportar/google')
        .set('Authorization', tokenProfA)
        .send({ spreadsheetId: 'sheet-export' });

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        source: 'export',
        spreadsheetId: 'sheet-export',
        spreadsheetName: 'Exportação Existente',
        exported: { pacientes: 1, agendamentos: 1 },
      });

      const spreadsheet = spreadsheets.get('sheet-export') as FakeSpreadsheet;
      const pacientesTab = spreadsheet.tabs.find((tab) => tab.title === 'Pacientes') as FakeTab;
      const agendamentosTab = spreadsheet.tabs.find(
        (tab) => tab.title === 'Agendamentos',
      ) as FakeTab;
      const outraTab = spreadsheet.tabs.find((tab) => tab.title === 'Outra') as FakeTab;

      expect(pacientesTab.rows[0]).toEqual(PACIENTE_HEADERS);
      expect(pacientesTab.rows).toHaveLength(2);
      expect(pacientesTab.rows[1][0]).toBe(String(pacienteAId));
      expect(String(pacientesTab.rows[1][1])).toBe(`'${formulaName}`);
      expect(pacientesTab.rows[1][2]).toBe(EMAIL_PAC_A);

      expect(agendamentosTab.rows[0]).toEqual(AGENDAMENTO_HEADERS);
      expect(agendamentosTab.rows).toHaveLength(2);
      expect(agendamentosTab.rows[1][0]).toBe(String(agendamentoAId));
      expect(agendamentosTab.rows[1][2]).toBe(`'${formulaName}`);
      expect(agendamentosTab.rows[1][10]).toBe(`'${formulaObs}`);

      expect(outraTab.rows).toEqual([['manter', 'intacto']]);
      expect(clearCalls.map((call) => call.title).sort()).toEqual([
        'Agendamentos',
        'Pacientes',
      ]);
      expect(JSON.stringify(pacientesTab.rows)).not.toContain(EMAIL_PAC_B);
    } finally {
      await prisma.usuario.update({ where: { id: pacUserAId }, data: { nome: originalName } });
      await prisma.agendamento.update({
        where: { id: agendamentoAId },
        data: { observacao: 'Inicial' },
      });
    }
  });

  it('exporta para uma nova planilha quando nenhum spreadsheetId é informado', async () => {
    const response = await request(app)
      .post('/planilhas/exportar/google')
      .set('Authorization', tokenProfA)
      .send({ titulo: 'Nova Exportação' });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      source: 'export',
      spreadsheetName: 'Nova Exportação',
      exported: { pacientes: 1, agendamentos: 1 },
    });
    expect(response.body.spreadsheetUrl).toContain(response.body.spreadsheetId);

    const spreadsheet = spreadsheets.get(response.body.spreadsheetId) as FakeSpreadsheet;
    expect(spreadsheet.tabs.map((tab) => tab.title)).toEqual(['Pacientes', 'Agendamentos']);
    expect(spreadsheet.tabs[0].rows).toHaveLength(2);
    expect(spreadsheet.tabs[0].rows[0]).toEqual(PACIENTE_HEADERS);
    expect(spreadsheet.tabs[1].rows).toHaveLength(2);
    expect(spreadsheet.tabs[1].rows[0]).toEqual(AGENDAMENTO_HEADERS);
  });

  it('importa CSV real via Python e confirma de forma idempotente', async () => {
    const novoEmail = `${PREFIX}novo@lupsitest.com`;
    const csv = [
      'id,nome,email,idade',
      `,Novo Paciente,${novoEmail},28`,
      `${pacienteAId},Paciente A Atualizado,${EMAIL_PAC_A},35`,
    ].join('\n');

    const upload = await request(app)
      .post('/planilhas/importar/arquivo?filename=pacientes.csv')
      .set('Authorization', tokenProfA)
      .set('Content-Type', 'application/octet-stream')
      .send(Buffer.from(csv, 'utf8'));

    expect(upload.status).toBe(200);
    expect(upload.body).toMatchObject({
      source: 'file',
      spreadsheetName: 'pacientes.csv',
    });
    expect(upload.body.sheets[0]).toMatchObject({
      dataset: 'pacientes',
      headers: PACIENTE_HEADERS,
      rowCount: 2,
    });
    expect(upload.body.sheets[0].rows).toEqual([
      { id: '', nome: 'Novo Paciente', email: novoEmail, idade: '28' },
      {
        id: String(pacienteAId),
        nome: 'Paciente A Atualizado',
        email: EMAIL_PAC_A,
        idade: '35',
      },
    ]);

    const rows = upload.body.sheets[0].rows;
    const firstConfirm = await request(app)
      .post('/planilhas/importar/confirmar')
      .set('Authorization', tokenProfA)
      .send({ pacientes: rows, senha: SENHA });
    expect(firstConfirm.status).toBe(200);
    expect(firstConfirm.body).toEqual({
      ok: true,
      pacientes: { created: 1, updated: 1, skipped: 0, errors: [] },
      agendamentos: { created: 0, updated: 0, skipped: 0, errors: [] },
    });

    const novo = await prisma.paciente.findFirst({
      where: { profissionalId: profAId, usuario: { email: novoEmail } },
      include: { usuario: true },
    });
    expect(novo).toBeTruthy();
    expect(novo?.idade).toBe(28);
    expect(novo?.usuario?.nome).toBe('Novo Paciente');
    expect(novo?.usuario?.role).toBe('PACIENTE');

    const atualizado = await prisma.paciente.findUnique({
      where: { id: pacienteAId },
      include: { usuario: true },
    });
    expect(atualizado?.idade).toBe(35);
    expect(atualizado?.usuario?.nome).toBe('Paciente A Atualizado');

    const secondConfirm = await request(app)
      .post('/planilhas/importar/confirmar')
      .set('Authorization', tokenProfA)
      .send({ pacientes: rows, senha: SENHA });
    expect(secondConfirm.status).toBe(200);
    expect(secondConfirm.body.pacientes).toEqual({
      created: 0,
      updated: 2,
      skipped: 0,
      errors: [],
    });

    const totalProfA = await prisma.paciente.count({ where: { profissionalId: profAId } });
    expect(totalProfA).toBe(2);
  });

  it('exige a senha atual para confirmar a importação', async () => {
    const missing = await request(app)
      .post('/planilhas/importar/confirmar')
      .set('Authorization', tokenProfA)
      .send({ pacientes: [] , agendamentos: [{ foo: 'bar' }] });
    expect(missing.status).toBe(400);
    expect(missing.body.code).toBe('PASSWORD_REQUIRED');

    const invalid = await request(app)
      .post('/planilhas/importar/confirmar')
      .set('Authorization', tokenProfA)
      .send({ senha: 'senha-errada', agendamentos: [{ foo: 'bar' }] });
    expect(invalid.status).toBe(401);
    expect(invalid.body.code).toBe('INVALID_PASSWORD');
  });

  it('não atualiza paciente por ID quando o e-mail não confirma a identidade', async () => {
    const before = await prisma.usuario.findUnique({ where: { id: pacUserAId }, select: { nome: true, email: true } });
    const response = await request(app)
      .post('/planilhas/importar/confirmar')
      .set('Authorization', tokenProfA)
      .send({
        senha: SENHA,
        pacientes: [{ id: String(pacienteAId), nome: 'Alterado', email: `${PREFIX}outro@lupsitest.com`, idade: '25' }],
      });

    expect(response.status).toBe(200);
    expect(response.body.pacientes.errors[0].message).toBe('E-mail não corresponde ao paciente identificado pelo ID');
    const unchanged = await prisma.paciente.findUnique({ where: { id: pacienteAId }, include: { usuario: true } });
    expect(unchanged?.usuario?.nome).toBe(before?.nome);
    expect(unchanged?.usuario?.email).toBe(before?.email);
  });

  it('isola pacientes de outros profissionais e não vaza dados nos erros', async () => {
    const invaderEmail = `${PREFIX}invasor@lupsitest.com`;
    const response = await request(app)
      .post('/planilhas/importar/confirmar')
      .set('Authorization', tokenProfA)
      .send({ senha: SENHA,
        pacientes: [
          {
            id: String(pacienteBId),
            nome: 'Invasor',
            email: invaderEmail,
            idade: '20',
          },
          {
            id: '',
            nome: 'Duplicado',
            email: EMAIL_PAC_B,
            idade: '22',
          },
        ],
      });

    expect(response.status).toBe(200);
    expect(response.body.pacientes.created).toBe(0);
    expect(response.body.pacientes.updated).toBe(0);
    expect(response.body.pacientes.skipped).toBe(2);
    expect(response.body.pacientes.errors).toHaveLength(2);
    expect(response.body.pacientes.errors[0].message).toBe(
      'Paciente não pertence a este usuário',
    );
    expect(response.body.pacientes.errors[1].message).toBe('E-mail já cadastrado no LuPsic');
    expect(JSON.stringify(response.body)).not.toContain('Paciente B');
    expect(JSON.stringify(response.body)).not.toContain(EMAIL_PAC_B);

    const pacienteB = await prisma.paciente.findUnique({
      where: { id: pacienteBId },
      include: { usuario: true },
    });
    expect(pacienteB?.usuario?.nome).toBe('Paciente B');
    expect(pacienteB?.usuario?.email).toBe(EMAIL_PAC_B);
    expect(pacienteB?.idade).toBe(40);
    expect(
      await prisma.usuario.findFirst({ where: { email: invaderEmail } }),
    ).toBeNull();
  });

  it('aceita confirmação acima de 100 KB e respeita o limite de 1000 linhas', async () => {
    const oversizedBodyRows = Array.from({ length: 1000 }, () => ({
      foo: 'x'.repeat(150),
    }));
    const tooLargeForDefaultParser = JSON.stringify({ pacientes: oversizedBodyRows });
    expect(Buffer.byteLength(tooLargeForDefaultParser)).toBeGreaterThan(100 * 1024);

    const response = await request(app)
      .post('/planilhas/importar/confirmar')
      .set('Authorization', tokenProfA)
      .send({ pacientes: oversizedBodyRows, senha: SENHA });
    expect(response.status).toBe(200);
    expect(response.body.pacientes.created).toBe(0);
    expect(response.body.pacientes.updated).toBe(0);
    expect(response.body.pacientes.skipped).toBe(1000);
    expect(response.body.pacientes.errors).toHaveLength(500);

    const exceeded = await request(app)
      .post('/planilhas/importar/confirmar')
      .set('Authorization', tokenProfA)
      .send({ pacientes: [...oversizedBodyRows, { foo: 'extra' }], senha: SENHA });
    expect(exceeded.status).toBe(400);
    expect(exceeded.body.code).toBe('IMPORT_LIMIT_EXCEEDED');
  });

  it('importa e atualiza agendamentos resolvendo paciente/sala e evitando duplicidade', async () => {
    const inicioAtualizado = '2026-12-15T12:00:00.000Z';
    const fimAtualizado = '2026-12-15T13:00:00.000Z';
    const inicioNovo = '2026-12-22T14:00:00.000Z';
    const fimNovo = '2026-12-22T15:00:00.000Z';

    const rows = [
      {
        id: String(agendamentoAId),
        pacienteEmail: EMAIL_PAC_A,
        profissionalEmail: EMAIL_PROF_A,
        salaNumero: String(salaANumero),
        dataHoraInicio: inicioAtualizado,
        dataHoraFim: fimAtualizado,
        status: 'CONFIRMADO',
        observacao: 'Atualizado via planilha',
      },
      {
        id: '',
        paciente: 'Paciente A Atualizado',
        profissionalEmail: EMAIL_PROF_A,
        sala: salaANome,
        dataHoraInicio: inicioNovo,
        dataHoraFim: fimNovo,
        status: 'PENDENTE',
        observacao: 'Novo via planilha',
      },
      {
        id: '',
        pacienteId: String(pacienteBId),
        salaNumero: String(salaANumero),
        dataHoraInicio: '2026-12-23T10:00:00.000Z',
        status: 'PENDENTE',
      },
      {
        id: String(agendamentoBId),
        pacienteEmail: EMAIL_PAC_A,
        salaNumero: String(salaANumero),
        dataHoraInicio: '2026-12-24T10:00:00.000Z',
        status: 'PENDENTE',
      },
      {
        id: '',
        pacienteEmail: EMAIL_PAC_A,
        profissionalEmail: EMAIL_PROF_B,
        salaNumero: String(salaANumero),
        dataHoraInicio: '2026-12-25T10:00:00.000Z',
        status: 'PENDENTE',
      },
      {
        id: '',
        pacienteEmail: EMAIL_PAC_A,
        salaNumero: String(salaANumero),
        dataHoraInicio: '2026-12-26T10:00:00.000Z',
        dataHoraFim: '2026-12-26T09:00:00.000Z',
        status: 'PENDENTE',
      },
      {
        id: '',
        pacienteEmail: EMAIL_PAC_A,
        salaNumero: String(salaANumero),
        dataHoraInicio: '2026-12-27T10:00:00.000Z',
        dataHoraFim: '2026-12-27T11:00:00.000Z',
        status: 'INVALIDO',
      },
    ];

    const first = await request(app)
      .post('/planilhas/importar/confirmar')
      .set('Authorization', tokenProfA)
      .send({ agendamentos: rows, senha: SENHA });
    expect(first.status).toBe(200);
    expect(first.body.agendamentos).toMatchObject({
      created: 1,
      updated: 1,
      skipped: 5,
    });
    expect(first.body.agendamentos.errors.map((item: { row: number; message: string }) => item.message)).toEqual([
      'Paciente não encontrado para este usuário',
      'Agendamento não pertence a este usuário',
      'profissionalEmail não corresponde ao usuário autenticado',
      'Data/hora de fim deve ser posterior ao início',
      'Status inválido',
    ]);

    const updated = await prisma.agendamento.findUnique({
      where: { id: agendamentoAId },
    });
    expect(updated).toMatchObject({
      pacienteId: pacienteAId,
      salaId: salaAId,
      status: 'CONFIRMADO',
      observacao: 'Atualizado via planilha',
    });
    expect(updated?.dataHoraInicio.toISOString()).toBe(inicioAtualizado);

    const created = await prisma.agendamento.findFirst({
      where: { usuarioId: profAId, dataHoraInicio: new Date(inicioNovo) },
    });
    expect(created).toMatchObject({
      pacienteId: pacienteAId,
      salaId: salaAId,
      status: 'PENDENTE',
      observacao: 'Novo via planilha',
    });

    const untouchedOther = await prisma.agendamento.findUnique({
      where: { id: agendamentoBId },
    });
    expect(untouchedOther?.usuarioId).toBe(profBId);
    expect(untouchedOther?.dataHoraInicio.toISOString()).toBe('2026-12-16T10:00:00.000Z');

    const second = await request(app)
      .post('/planilhas/importar/confirmar')
      .set('Authorization', tokenProfA)
      .send({ agendamentos: rows, senha: SENHA });
    expect(second.status).toBe(200);
    expect(second.body.agendamentos).toMatchObject({
      created: 0,
      updated: 2,
      skipped: 5,
    });

    expect(
      await prisma.agendamento.count({ where: { usuarioId: profAId } }),
    ).toBe(2);
  });

  it('retorna REAUTH_REQUIRED quando o token Google de um usuário está inválido', async () => {
    const response = await request(app)
      .post('/planilhas/google')
      .set('Authorization', tokenProfB)
      .send({});
    expect(response.status).toBe(409);
    expect(response.body.code).toBe('REAUTH_REQUIRED');

    const connectionB = await prisma.googleSheetsConnection.findUnique({
      where: { usuarioId: profBId },
    });
    expect(connectionB?.status).toBe('ERROR');

    const stillWorksForA = await request(app)
      .post('/planilhas/google')
      .set('Authorization', tokenProfA)
      .send({});
    expect(stillWorksForA.status).toBe(201);
  });
});
