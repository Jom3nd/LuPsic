import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { PlanilhaError, type PlanilhaDataset, type RawPlanilhaSheet } from './planilhas.types';

const PYTHON_TIMEOUT_MS = 30_000;
const MAX_OUTPUT_BYTES = 20 * 1024 * 1024;

function resolveScriptPath(): string {
  const candidates = [
    path.resolve(__dirname, '../../scripts/planilhas/read_spreadsheet.py'),
    path.resolve(__dirname, '../../../scripts/planilhas/read_spreadsheet.py'),
    path.resolve(process.cwd(), 'scripts/planilhas/read_spreadsheet.py'),
    path.resolve(process.cwd(), 'backend/scripts/planilhas/read_spreadsheet.py'),
  ];
  const found = candidates.find((candidate) => fs.existsSync(candidate));
  if (!found) {
    throw new PlanilhaError('Leitor de planilhas não encontrado no servidor', 500, 'READER_NOT_FOUND');
  }
  return found;
}

interface RunnerResult {
  stdout: string;
}

function runWithBinary(
  binary: string,
  scriptPath: string,
  args: string[],
  stdin?: string,
): Promise<RunnerResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, [scriptPath, ...args], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });

    let stdout = '';
    let stderr = '';
    let stdoutBytes = 0;
    let settled = false;
    let timedOut = false;

    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn();
    };

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, PYTHON_TIMEOUT_MS);

    child.stdout.on('data', (chunk: Buffer) => {
      stdoutBytes += chunk.length;
      if (stdoutBytes > MAX_OUTPUT_BYTES) {
        child.kill();
        finish(() => reject(new PlanilhaError('Planilha muito grande para leitura', 413, 'SPREADSHEET_TOO_LARGE')));
        return;
      }
      stdout += chunk.toString('utf8');
    });

    child.stderr.on('data', (chunk: Buffer) => {
      if (stderr.length < 2000) stderr += chunk.toString('utf8');
    });

    child.on('error', (error) => {
      finish(() => reject(error));
    });

    child.on('close', (code) => {
      if (settled) return;
      if (timedOut) {
        finish(() => reject(new PlanilhaError('Tempo limite ao ler a planilha', 504, 'SPREADSHEET_READ_TIMEOUT')));
        return;
      }
      if (code !== 0) {
        const lastLine = stderr.trim().split(/\r?\n/).filter(Boolean).pop() ?? '';
        const message = lastLine.slice(0, 300) || 'Não foi possível ler a planilha';
        finish(() => reject(new PlanilhaError(message, 422, 'INVALID_SPREADSHEET')));
        return;
      }
      finish(() => resolve({ stdout }));
    });

    if (stdin !== undefined) child.stdin.end(stdin);
    else child.stdin.end();
  });
}

async function runPython(args: string[], stdin?: string): Promise<unknown> {
  const scriptPath = resolveScriptPath();
  const candidates = [
    process.env.PYTHON_BIN?.trim(),
    process.platform === 'win32' ? 'python' : 'python3',
    process.platform === 'win32' ? 'python3' : 'python',
  ].filter((value): value is string => Boolean(value));
  const uniqueCandidates = [...new Set(candidates)];

  for (const binary of uniqueCandidates) {
    try {
      const result = await runWithBinary(binary, scriptPath, args, stdin);
      try {
        return JSON.parse(result.stdout);
      } catch {
        throw new PlanilhaError(
          'Resposta inválida do leitor de planilhas',
          502,
          'INVALID_READER_RESPONSE',
        );
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') continue;
      throw error;
    }
  }

  throw new PlanilhaError(
    'Python não está disponível no servidor para ler planilhas',
    503,
    'PYTHON_UNAVAILABLE',
  );
}

function normalizeDataset(value: unknown): PlanilhaDataset {
  return value === 'pacientes' || value === 'agendamentos' ? value : 'desconhecido';
}

function normalizeSheetsOutput(payload: unknown): RawPlanilhaSheet[] {
  if (!payload || typeof payload !== 'object' || !Array.isArray((payload as { sheets?: unknown }).sheets)) {
    throw new PlanilhaError('Resposta inválida do leitor de planilhas', 502, 'INVALID_READER_RESPONSE');
  }

  return ((payload as { sheets: unknown[] }).sheets)
    .filter((sheet): sheet is Record<string, unknown> => typeof sheet === 'object' && sheet !== null)
    .map((sheet) => {
      const headers = Array.isArray(sheet.headers)
        ? (sheet.headers as unknown[]).map((header) => String(header ?? '').trim())
        : [];
      const rows = Array.isArray(sheet.rows)
        ? (sheet.rows as unknown[]).filter((row): row is unknown[] => Array.isArray(row))
        : [];
      const mapping: Record<string, string> = {};
      if (sheet.mapping && typeof sheet.mapping === 'object' && !Array.isArray(sheet.mapping)) {
        for (const [field, header] of Object.entries(sheet.mapping as Record<string, unknown>)) {
          if (typeof header === 'string' && header.trim()) mapping[field] = header.trim();
        }
      }
      const unmappedHeaders = Array.isArray(sheet.unmappedHeaders)
        ? (sheet.unmappedHeaders as unknown[]).map((header) => String(header ?? '').trim())
        : [];

      return {
        title: String(sheet.title ?? 'Planilha').trim() || 'Planilha',
        headers,
        rows,
        mapping,
        unmappedHeaders,
        dataset: normalizeDataset(sheet.dataset),
      };
    });
}

export async function readSpreadsheetFile(filePath: string): Promise<RawPlanilhaSheet[]> {
  const payload = await runPython(['--file', filePath]);
  return normalizeSheetsOutput(payload);
}

export async function readGoogleValues(
  sheets: Array<{ title: string; values: unknown[][] }>,
): Promise<RawPlanilhaSheet[]> {
  const payload = await runPython(['--google-json'], JSON.stringify({ sheets }));
  return normalizeSheetsOutput(payload);
}
