import axios from 'axios';
import {
  clearSheetValues,
  createGoogleSpreadsheet,
  ensureGoogleSpreadsheetTabs,
} from '../integracoes/google-sheets.google-api';

function axiosError(status: number, data: unknown) {
  return Object.assign(new Error(`HTTP ${status}`), {
    isAxiosError: true,
    response: { status, data, headers: {} },
    config: {},
    toJSON: () => ({}),
  });
}

describe('Google Sheets API — planilhas', () => {
  const postSpy = jest.spyOn(axios, 'post');
  const getSpy = jest.spyOn(axios, 'get');

  afterEach(() => {
    postSpy.mockReset();
    getSpy.mockReset();
  });

  afterAll(() => {
    postSpy.mockRestore();
    getSpy.mockRestore();
  });

  it('cria planilha com abas e URL de edição', async () => {
    postSpy.mockResolvedValueOnce({
      data: {
        spreadsheetId: 'novo-id',
        spreadsheetUrl: 'https://docs.google.com/spreadsheets/d/novo-id/edit',
        properties: { title: 'Minha Planilha' },
        sheets: [
          { properties: { sheetId: 10, title: 'Pacientes', index: 0 } },
          { properties: { sheetId: 11, title: 'Agendamentos', index: 1 } },
        ],
      },
    });

    const result = await createGoogleSpreadsheet('token-123', 'Minha Planilha', [
      'Pacientes',
      'Agendamentos',
      'pacientes',
    ]);

    expect(result).toEqual({
      spreadsheetId: 'novo-id',
      spreadsheetName: 'Minha Planilha',
      spreadsheetUrl: 'https://docs.google.com/spreadsheets/d/novo-id/edit',
      tabs: [
        { sheetId: 10, title: 'Pacientes', index: 0 },
        { sheetId: 11, title: 'Agendamentos', index: 1 },
      ],
    });
    expect(postSpy).toHaveBeenCalledWith(
      'https://sheets.googleapis.com/v4/spreadsheets',
      {
        properties: { title: 'Minha Planilha' },
        sheets: [
          { properties: { title: 'Pacientes' } },
          { properties: { title: 'Agendamentos' } },
        ],
      },
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: 'Bearer token-123',
          'Content-Type': 'application/json',
        }),
      }),
    );
  });

  it('rejeita resposta de criação sem spreadsheetId', async () => {
    postSpy.mockResolvedValueOnce({ data: { properties: { title: 'Sem ID' } } });
    await expect(createGoogleSpreadsheet('token', 'Sem ID', ['Pacientes'])).rejects.toMatchObject({
      status: 502,
      code: 'GOOGLE_SHEETS_ERROR',
    });
  });

  it('adiciona apenas abas ausentes e relê metadados', async () => {
    let added = false;
    getSpy.mockImplementation(async () => ({
      data: {
        properties: { title: 'Existente' },
        sheets: [
          { properties: { sheetId: 1, title: 'Pacientes', index: 0 } },
          ...(added
            ? [{ properties: { sheetId: 2, title: 'Agendamentos', index: 1 } }]
            : [{ properties: { sheetId: 9, title: 'Outra', index: 1 } }]),
        ],
      },
    }));
    postSpy.mockImplementation(async (url: string) => {
      if (url === 'https://sheets.googleapis.com/v4/spreadsheets/existente:batchUpdate') {
        added = true;
        return { data: {} };
      }
      throw axiosError(500, { error: { message: 'unexpected' } });
    });

    const result = await ensureGoogleSpreadsheetTabs('token-x', 'existente', [
      'Pacientes',
      'Agendamentos',
    ]);

    expect(result.spreadsheetName).toBe('Existente');
    expect(result.tabs.map((tab) => tab.title)).toEqual(['Pacientes', 'Agendamentos']);
    expect(getSpy).toHaveBeenCalledTimes(2);
    expect(postSpy).toHaveBeenCalledTimes(1);
    expect(postSpy).toHaveBeenCalledWith(
      'https://sheets.googleapis.com/v4/spreadsheets/existente:batchUpdate',
      {
        requests: [{ addSheet: { properties: { title: 'Agendamentos' } } }],
      },
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: 'Bearer token-x' }),
      }),
    );
  });

  it('não cria abas quando todas já existem', async () => {
    getSpy.mockResolvedValueOnce({
      data: {
        properties: { title: 'Completa' },
        sheets: [
          { properties: { sheetId: 1, title: 'Pacientes', index: 0 } },
          { properties: { sheetId: 2, title: 'Agendamentos', index: 1 } },
        ],
      },
    });

    const result = await ensureGoogleSpreadsheetTabs('token', 'completa', [
      'Pacientes',
      'Agendamentos',
    ]);

    expect(result.tabs).toHaveLength(2);
    expect(postSpy).not.toHaveBeenCalled();
  });

  it('limpa apenas o range informado com token Bearer', async () => {
    postSpy.mockResolvedValueOnce({ data: { clearedRange: "'Pacientes'!A:ZZ" } });

    await clearSheetValues('token-clear', 'sheet-1', "'Pacientes'!A:ZZ");

    expect(postSpy).toHaveBeenCalledTimes(1);
    const [url, body, config] = postSpy.mock.calls[0];
    expect(decodeURIComponent(url)).toBe(
      "https://sheets.googleapis.com/v4/spreadsheets/sheet-1/values/'Pacientes'!A:ZZ:clear",
    );
    expect(body).toEqual({});
    expect(config).toEqual(
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: 'Bearer token-clear' }),
      }),
    );
  });

  it('mapeia 401 do Google para REAUTH_REQUIRED', async () => {
    postSpy.mockRejectedValueOnce(axiosError(401, { error: { message: 'Invalid Credentials' } }));
    await expect(clearSheetValues('token-ruim', 'sheet-1', "'Pacientes'!A:ZZ")).rejects.toMatchObject({
      status: 409,
      code: 'REAUTH_REQUIRED',
    });
  });
});
