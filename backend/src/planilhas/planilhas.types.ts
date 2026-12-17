export type PlanilhaDataset = 'pacientes' | 'agendamentos' | 'desconhecido';

export const PLANILHA_DATASET_FIELDS = {
  pacientes: ['id', 'nome', 'email', 'idade', 'criadoEm'],
  agendamentos: [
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
  ],
} as const;

export const PLANILHA_EXPORT_HEADERS = {
  pacientes: ['id', 'nome', 'email', 'idade'],
  agendamentos: [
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
  ],
} as const;

export class PlanilhaError extends Error {
  constructor(
    message: string,
    public readonly status = 400,
    public readonly code = 'PLANILHA_ERROR',
  ) {
    super(message);
    this.name = 'PlanilhaError';
  }
}

export interface RawPlanilhaSheet {
  title: string;
  headers: string[];
  rows: unknown[][];
  mapping: Record<string, string>;
  unmappedHeaders: string[];
  dataset: PlanilhaDataset;
}

export interface PlanilhaSheet {
  title: string;
  dataset: PlanilhaDataset;
  headers: string[];
  rawHeaders: string[];
  mapping: Record<string, string>;
  unmappedHeaders: string[];
  rows: Record<string, string>[];
  rowCount: number;
  totalRows: number;
  truncated: boolean;
  aiAssisted: boolean;
}

export interface PlanilhaPreview {
  source: 'google' | 'file' | 'export' | 'create';
  spreadsheetId?: string;
  spreadsheetName: string;
  spreadsheetUrl?: string;
  sheets: PlanilhaSheet[];
}

export interface PlanilhaRowError {
  row: number;
  message: string;
}

export interface PlanilhaImportSummary {
  created: number;
  updated: number;
  skipped: number;
  errors: PlanilhaRowError[];
}

export interface PlanilhaConfirmResult {
  ok: true;
  pacientes: PlanilhaImportSummary;
  agendamentos: PlanilhaImportSummary;
}
