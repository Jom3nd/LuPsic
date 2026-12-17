import axios from 'axios';
import {
  PLANILHA_DATASET_FIELDS,
  type PlanilhaDataset,
  type PlanilhaSheet,
  type RawPlanilhaSheet,
} from './planilhas.types';

export interface AIMappingResult {
  dataset?: PlanilhaDataset;
  mapping: Record<string, string>;
}

interface AIParsedResponse {
  dataset?: unknown;
  mapping?: unknown;
}

function asDataset(value: unknown): PlanilhaDataset | undefined {
  return value === 'pacientes' || value === 'agendamentos' || value === 'desconhecido'
    ? value
    : undefined;
}

function allowedFields(dataset: PlanilhaDataset): string[] {
  if (dataset === 'desconhecido') return [];
  return [...PLANILHA_DATASET_FIELDS[dataset]];
}

function parseAIJson(text: string): AIParsedResponse | null {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    const parsed = JSON.parse(text.slice(start, end + 1).replace(/```(?:json)?/g, '').trim());
    return typeof parsed === 'object' && parsed !== null ? (parsed as AIParsedResponse) : null;
  } catch {
    return null;
  }
}

export async function mapFieldsWithAI(
  rawHeaders: string[],
  dataset: PlanilhaDataset,
): Promise<AIMappingResult | null> {
  if (process.env.PLANILHAS_AI_ENABLED === 'false') return null;
  const headers = rawHeaders.map((header) => header.trim()).filter(Boolean);
  if (headers.length === 0) return null;

  const fieldsDescription = Object.entries(PLANILHA_DATASET_FIELDS)
    .map(([name, fields]) => `- ${name}: ${fields.join(', ')}`)
    .join('\n');

  const prompt = `Você mapeia cabeçalhos de planilhas para o LuPsic.
Conjuntos de dados e campos canônicos permitidos:
${fieldsDescription}

Cabeçalhos recebidos (JSON):
${JSON.stringify(headers)}
Conjunto sugerido pela heurística: ${dataset}

Retorne SOMENTE um JSON válido, sem texto ou markdown, no formato:
{"dataset":"pacientes|agendamentos|desconhecido","mapping":{"campoCanonico":"cabeçalho original"}}
Mapeie somente quando tiver certeza. Use exatamente o texto original de um dos cabeçalhos recebidos como valor. Para o campo "id", use apenas um cabeçalho de identificação do próprio registro.`;

  try {
    const baseUrl = (process.env.OLLAMA_URL?.trim() || 'http://localhost:11434').replace(/\/+$/, '');
    const timeout = Number(process.env.PLANILHAS_AI_TIMEOUT_MS);
    const response = await axios.post<{ response?: string }>(
      `${baseUrl}/api/generate`,
      {
        model: process.env.OLLAMA_MODEL?.trim() || 'qwen3:4b',
        prompt,
        stream: false,
        format: 'json',
        options: { temperature: 0, num_predict: 600 },
      },
      { timeout: Number.isFinite(timeout) && timeout > 0 ? timeout : 5000 },
    );

    if (typeof response.data?.response !== 'string') return null;
    const parsed = parseAIJson(response.data.response);
    if (!parsed || typeof parsed.mapping !== 'object' || parsed.mapping === null) return null;

    const aiDataset = asDataset(parsed.dataset);
    const targetDataset = aiDataset && aiDataset !== 'desconhecido' ? aiDataset : dataset;
    const allowed = new Set(
      targetDataset === 'desconhecido'
        ? [...PLANILHA_DATASET_FIELDS.pacientes, ...PLANILHA_DATASET_FIELDS.agendamentos]
        : allowedFields(targetDataset),
    );

    const headerByLower = new Map(headers.map((header) => [header.toLowerCase(), header]));
    const mapping: Record<string, string> = {};
    const usedHeaders = new Set<string>();
    for (const [field, rawHeader] of Object.entries(parsed.mapping as Record<string, unknown>)) {
      if (!allowed.has(field) || typeof rawHeader !== 'string') continue;
      const original = headerByLower.get(rawHeader.trim().toLowerCase());
      if (!original || usedHeaders.has(original)) continue;
      mapping[field] = original;
      usedHeaders.add(original);
    }

    if (Object.keys(mapping).length === 0 && !aiDataset) return null;
    return { dataset: aiDataset, mapping };
  } catch {
    return null;
  }
}

function cleanCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  return String(value).trim();
}

function uniqueHeaders(headers: string[]): string[] {
  const seen = new Map<string, number>();
  return headers.map((raw, index) => {
    const base = raw.trim() || `Coluna ${index + 1}`;
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base} (${count + 1})`;
  });
}

export interface MapSheetsOptions {
  maxRows?: number;
  skipAI?: boolean;
}

export async function mapSheets(
  rawSheets: RawPlanilhaSheet[],
  options: MapSheetsOptions = {},
): Promise<PlanilhaSheet[]> {
  const maxRows = options.maxRows ?? 2000;

  return Promise.all(
    rawSheets.map(async (raw) => {
      const rawHeaders = (raw.headers ?? []).map((header) => String(header ?? '').trim());
      const rawRows = Array.isArray(raw.rows) ? raw.rows : [];
      let dataset: PlanilhaDataset = asDataset(raw.dataset) ?? 'desconhecido';
      let mapping: Record<string, string> = {};

      if (dataset !== 'desconhecido') {
        const allowed = new Set(allowedFields(dataset));
        const used = new Set<string>();
        for (const [field, original] of Object.entries(raw.mapping ?? {})) {
          const header = typeof original === 'string' ? original.trim() : '';
          if (!allowed.has(field) || !rawHeaders.includes(header) || used.has(header)) continue;
          mapping[field] = header;
          used.add(header);
        }
      }

      const usedHeaders = new Set(Object.values(mapping));
      const needsAI =
        !options.skipAI &&
        (dataset === 'desconhecido' || rawHeaders.some((header) => header && !usedHeaders.has(header)));

      let aiAssisted = false;
      if (needsAI) {
        const ai = await mapFieldsWithAI(rawHeaders, dataset);
        if (ai) {
          if (
            dataset === 'desconhecido' &&
            ai.dataset &&
            ai.dataset !== 'desconhecido' &&
            Object.keys(ai.mapping).length > 0
          ) {
            dataset = ai.dataset;
            const allowed = new Set(allowedFields(dataset));
            const used = new Set<string>();
            mapping = Object.fromEntries(
              Object.entries(mapping).filter(([field, header]) => {
                if (!allowed.has(field) || !rawHeaders.includes(header) || used.has(header)) return false;
                used.add(header);
                return true;
              }),
            );
          }
          if (dataset !== 'desconhecido') {
            const allowed = new Set(allowedFields(dataset));
            const used = new Set(Object.values(mapping));
            for (const [field, original] of Object.entries(ai.mapping)) {
              const header = original.trim();
              if (!allowed.has(field) || mapping[field] || !rawHeaders.includes(header) || used.has(header)) continue;
              mapping[field] = header;
              used.add(header);
              aiAssisted = true;
            }
          }
        }
      }

      if (dataset === 'desconhecido') mapping = {};
      const headers =
        dataset === 'desconhecido'
          ? uniqueHeaders(rawHeaders)
          : allowedFields(dataset).filter((field) => Boolean(mapping[field]));
      const headerIndex = new Map<string, number>();
      rawHeaders.forEach((header, index) => {
        if (!header) return;
        if (!headerIndex.has(header)) headerIndex.set(header, index);
      });

      const usedOriginalHeaders = new Set(Object.values(mapping));
      const unmappedHeaders = rawHeaders.filter(
        (header) => header && !usedOriginalHeaders.has(header),
      );

      const allRows: Record<string, string>[] = [];
      for (const row of rawRows) {
        if (!Array.isArray(row)) continue;
        const record: Record<string, string> = {};
        if (dataset === 'desconhecido') {
          headers.forEach((header, index) => {
            record[header] = cleanCell(row[index]);
          });
        } else {
          for (const field of headers) {
            const column = headerIndex.get(mapping[field]);
            record[field] = column === undefined ? '' : cleanCell(row[column]);
          }
        }
        if (Object.values(record).some((value) => value !== '')) allRows.push(record);
      }

      const truncated = allRows.length > maxRows;
      const rows = truncated ? allRows.slice(0, maxRows) : allRows;

      return {
        title: String(raw.title ?? 'Planilha'),
        dataset,
        headers,
        rawHeaders,
        mapping,
        unmappedHeaders,
        rows,
        rowCount: rows.length,
        totalRows: allRows.length,
        truncated,
        aiAssisted,
      } satisfies PlanilhaSheet;
    }),
  );
}
