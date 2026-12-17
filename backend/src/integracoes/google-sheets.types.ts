export class GoogleSheetsError extends Error {
  constructor(
    message: string,
    public readonly status = 400,
    public readonly code = 'GOOGLE_SHEETS_ERROR',
    public readonly transient = false,
    public readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = 'GoogleSheetsError';
  }
}

export const GOOGLE_SHEETS_DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';

export const GOOGLE_SHEETS_SCOPES = [
  'openid',
  'email',
  GOOGLE_SHEETS_DRIVE_SCOPE,
].join(' ');

export function hasRequiredGoogleSheetsScope(scope: string | undefined): boolean {
  return (scope ?? '').split(/\s+/).includes(GOOGLE_SHEETS_DRIVE_SCOPE);
}

export const DATASET_FIELDS = {
  pacientes: ['id', 'nome', 'email', 'idade', 'criadoEm'],
  agenda: ['id', 'pacienteId', 'paciente', 'dataHoraInicio', 'status'],
} as const;

export type GoogleSheetsDataset = keyof typeof DATASET_FIELDS;

export const GOOGLE_SHEETS_DATASETS: GoogleSheetsDataset[] = ['pacientes', 'agenda'];

export interface GoogleSheetTab {
  sheetId: number;
  title: string;
  index: number;
}

export interface GoogleSheetsDatasetConfig {
  enabled: boolean;
  sheetId: number | null;
  sheetName: string;
  fields: string[];
}

export type GoogleSheetsSyncConfig = Record<GoogleSheetsDataset, GoogleSheetsDatasetConfig>;

export function emptySyncConfig(): GoogleSheetsSyncConfig {
  return {
    pacientes: { enabled: false, sheetId: null, sheetName: '', fields: [...DATASET_FIELDS.pacientes] },
    agenda: { enabled: false, sheetId: null, sheetName: '', fields: [...DATASET_FIELDS.agenda] },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function assertSpreadsheetId(value: unknown): string {
  if (typeof value !== 'string') {
    throw new GoogleSheetsError('ID da planilha inválido', 400, 'INVALID_SPREADSHEET');
  }
  const id = value.trim();
  if (!/^[a-zA-Z0-9_-]{3,200}$/.test(id)) {
    throw new GoogleSheetsError('ID da planilha inválido', 400, 'INVALID_SPREADSHEET');
  }
  return id;
}

export function normalizeSyncConfig(input: unknown, tabs: GoogleSheetTab[]): GoogleSheetsSyncConfig {
  if (!isRecord(input)) {
    throw new GoogleSheetsError('Configuração de sincronização inválida', 400, 'INVALID_CONFIG');
  }

  const config = emptySyncConfig();
  const usedTabs = new Map<number, GoogleSheetsDataset>();

  for (const dataset of GOOGLE_SHEETS_DATASETS) {
    const raw = input[dataset];
    if (!isRecord(raw)) {
      throw new GoogleSheetsError(`Configuração de ${dataset} inválida`, 400, 'INVALID_CONFIG');
    }

    if (typeof raw.enabled !== 'boolean') {
      throw new GoogleSheetsError(`Configuração de ${dataset} inválida`, 400, 'INVALID_CONFIG');
    }

    const allowedFields = DATASET_FIELDS[dataset] as readonly string[];
    if (!Array.isArray(raw.fields) || raw.fields.some((field) => typeof field !== 'string' || !allowedFields.includes(field))) {
      throw new GoogleSheetsError(`Campos inválidos para ${dataset}`, 400, 'INVALID_CONFIG');
    }

    const fields = [...new Set(raw.fields as string[])];
    if (fields.length === 0 || !fields.includes('id')) {
      throw new GoogleSheetsError(`O campo id é obrigatório para ${dataset}`, 400, 'INVALID_CONFIG');
    }

    const datasetConfig: GoogleSheetsDatasetConfig = {
      enabled: raw.enabled,
      sheetId: null,
      sheetName: '',
      fields: allowedFields.filter((field) => fields.includes(field)),
    };

    if (raw.enabled) {
      if (!Number.isInteger(raw.sheetId)) {
        throw new GoogleSheetsError(`Selecione uma aba para ${dataset}`, 400, 'INVALID_CONFIG');
      }
      const tab = tabs.find((item) => item.sheetId === raw.sheetId);
      if (!tab) {
        throw new GoogleSheetsError(`A aba selecionada para ${dataset} não existe mais na planilha`, 400, 'INVALID_TAB');
      }
      const duplicate = usedTabs.get(tab.sheetId);
      if (duplicate) {
        throw new GoogleSheetsError('Pacientes e Agenda precisam usar abas diferentes', 400, 'DUPLICATE_TAB');
      }
      usedTabs.set(tab.sheetId, dataset);
      datasetConfig.sheetId = tab.sheetId;
      datasetConfig.sheetName = tab.title;
    }

    config[dataset] = datasetConfig;
  }

  return config;
}
