import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const SCRIPT_PATH = path.resolve(__dirname, '../../scripts/planilhas/read_spreadsheet.py');
const TIMEOUT_MS = 30_000;

function pythonCandidates(): string[] {
  const candidates = [
    process.env.PYTHON_BIN,
    process.platform === 'win32' ? 'python' : 'python3',
    process.platform === 'win32' ? 'python3' : 'python',
  ].filter((value): value is string => Boolean(value));
  return [...new Set(candidates)];
}

function runPythonArgs(args: string[], input?: string) {
  let lastResult: ReturnType<typeof spawnSync> | null = null;
  for (const binary of pythonCandidates()) {
    const result = spawnSync(binary, args, {
      input,
      encoding: 'utf8',
      timeout: TIMEOUT_MS,
      maxBuffer: 20 * 1024 * 1024,
      windowsHide: true,
    });
    lastResult = result;
    if ((result.error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT') continue;
    return result;
  }
  return lastResult as ReturnType<typeof spawnSync>;
}

function runReader(args: string[], input?: string) {
  return runPythonArgs([SCRIPT_PATH, ...args], input);
}

function parseStdout(result: ReturnType<typeof spawnSync>) {
  expect(result.status).toBe(0);
  return JSON.parse(String(result.stdout));
}

describe('Leitor Python de planilhas', () => {
  let tempDir = '';

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lupsic-planilhas-reader-'));
  });

  afterEach(() => {
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('lê CSV simples id,nome,email,idade e classifica como pacientes', () => {
    const filePath = path.join(tempDir, 'pacientes.csv');
    fs.writeFileSync(filePath, 'id,nome,email,idade\n1,Ana,ana@x.com,30\n', 'utf8');

    const output = parseStdout(runReader(['--file', filePath]));

    expect(output.sheets).toHaveLength(1);
    expect(output.sheets[0]).toMatchObject({
      title: 'pacientes',
      dataset: 'pacientes',
      headers: ['id', 'nome', 'email', 'idade'],
      mapping: { id: 'id', nome: 'nome', email: 'email', idade: 'idade' },
      rows: [['1', 'Ana', 'ana@x.com', '30']],
    });
  });

  it('lê CSV com ponto e vírgula e acentos nos cabeçalhos', () => {
    const filePath = path.join(tempDir, 'dados.csv');
    fs.writeFileSync(filePath, 'ID;Nome;E-mail;Idade\n7;João;joao@x.com;41\n', 'utf8');

    const output = parseStdout(runReader(['--file', filePath]));

    expect(output.sheets[0].dataset).toBe('pacientes');
    expect(output.sheets[0].mapping).toEqual({
      id: 'ID',
      nome: 'Nome',
      email: 'E-mail',
      idade: 'Idade',
    });
    expect(output.sheets[0].rows).toEqual([['7', 'João', 'joao@x.com', '41']]);
  });

  it('lê XLSX via pandas/openpyxl', () => {
    const filePath = path.join(tempDir, 'agenda.xlsx');
    const code = [
      'from openpyxl import Workbook',
      `wb = Workbook()`,
      `ws = wb.active`,
      `ws.title = "Agendamentos"`,
      `ws.append(["id", "paciente", "sala", "dataHoraInicio", "status"])`,
      `ws.append([10, "Ana", "Sala 1", "2026-12-20T10:00:00.000Z", "PENDENTE"])`,
      `wb.save(r"${filePath.replace(/\\/g, '\\\\')}")`,
    ].join('\n');
    const created = runPythonArgs(['-c', code]);
    if (created.status !== 0) {
      throw new Error(String(created.stderr ?? 'Falha ao gerar XLSX de teste'));
    }
    expect(created.status).toBe(0);

    const output = parseStdout(runReader(['--file', filePath]));

    expect(output.sheets[0]).toMatchObject({
      title: 'Agendamentos',
      dataset: 'agendamentos',
      headers: ['id', 'paciente', 'sala', 'dataHoraInicio', 'status'],
      rows: [['10', 'Ana', 'Sala 1', '2026-12-20T10:00:00.000Z', 'PENDENTE']],
    });
  });

  it('processa JSON de abas do Google Sheets e classifica agendamentos', () => {
    const input = JSON.stringify({
      sheets: [
        {
          title: 'Pacientes',
          values: [
            ['Nome', 'E-mail', 'Idade'],
            ['Ana', 'ana@x.com', '30'],
          ],
        },
        {
          title: 'Agenda',
          values: [
            ['Paciente', 'Sala', 'DataHoraInicio', 'Status'],
            ['Ana', '1', '20/12/2026 10:00', 'PENDENTE'],
          ],
        },
      ],
    });

    const output = parseStdout(runReader(['--google-json'], input));

    expect(output.sheets).toHaveLength(2);
    expect(output.sheets[0].dataset).toBe('pacientes');
    expect(output.sheets[0].mapping).toEqual({ nome: 'Nome', email: 'E-mail', idade: 'Idade' });
    expect(output.sheets[1].dataset).toBe('agendamentos');
    expect(output.sheets[1].mapping).toEqual({
      paciente: 'Paciente',
      sala: 'Sala',
      dataHoraInicio: 'DataHoraInicio',
      status: 'Status',
    });
  });

  it('mantém como desconhecido cabeçalho isolado sem campos suficientes', () => {
    const input = JSON.stringify({
      sheets: [{ title: 'Só e-mail', values: [['email'], ['ana@x.com']] }],
    });

    const output = parseStdout(runReader(['--google-json'], input));

    expect(output.sheets[0].dataset).toBe('desconhecido');
    expect(output.sheets[0].mapping).toEqual({});
    expect(output.sheets[0].unmappedHeaders).toEqual(['email']);
  });

  it('retorna erro não-zero para arquivo vazio ou formato inválido', () => {
    const emptyPath = path.join(tempDir, 'vazio.csv');
    fs.writeFileSync(emptyPath, '', 'utf8');
    const empty = runReader(['--file', emptyPath]);
    expect(empty.status).not.toBe(0);
    expect(String(empty.stderr)).toMatch(/vazio/i);

    const txtPath = path.join(tempDir, 'arquivo.txt');
    fs.writeFileSync(txtPath, 'id,nome', 'utf8');
    const unsupported = runReader(['--file', txtPath]);
    expect(unsupported.status).not.toBe(0);
    expect(String(unsupported.stderr)).toMatch(/Formato/i);
  });

  it('rejeita CSV acima do limite de linhas antes de materializar a tabela', () => {
    const filePath = path.join(tempDir, 'grande.csv');
    fs.writeFileSync(filePath, `id,nome,email,idade\n${'1,Ana,ana@x.com,30\n'.repeat(5001)}`, 'utf8');
    const result = runReader(['--file', filePath]);
    expect(result.status).not.toBe(0);
    expect(String(result.stderr)).toContain('excede o limite de 5000 linhas');
  });
});
