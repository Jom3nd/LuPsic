import { getOAuthConfig, getPickerConfig } from '../integracoes/google-sheets.google-api';

const ENV_KEYS = [
  'GOOGLE_CREDENTIALS',
  'GOOGLE_CLIENT_ID',
  'GOOGLE_CLIENT_SECRET',
  'GOOGLE_REDIRECT_URI',
  'GOOGLE_PICKER_API_KEY',
  'GOOGLE_PICKER_APP_ID',
  'PICKER_API',
  'PROJECT_NUMBER',
  'APP_ID',
] as const;

const originalEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));

function clearEnv() {
  for (const key of ENV_KEYS) delete process.env[key];
}

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (originalEnv[key] === undefined) delete process.env[key];
    else process.env[key] = originalEnv[key];
  }
});

afterAll(() => {
  for (const key of ENV_KEYS) {
    if (originalEnv[key] === undefined) delete process.env[key];
    else process.env[key] = originalEnv[key];
  }
});

describe('Google Sheets configuration fallback', () => {
  it('lê client id, secret e redirect URI de GOOGLE_CREDENTIALS JSON', () => {
    clearEnv();
    process.env.GOOGLE_CREDENTIALS = JSON.stringify({
      web: {
        client_id: 'client-id.apps.googleusercontent.com',
        client_secret: 'client-secret',
        redirect_uris: ['http://localhost:3000/integracoes/google-sheets/oauth/callback'],
      },
    });

    expect(getOAuthConfig()).toEqual({
      clientId: 'client-id.apps.googleusercontent.com',
      clientSecret: 'client-secret',
      redirectUri: 'http://localhost:3000/integracoes/google-sheets/oauth/callback',
    });
  });

  it('prioriza variáveis explícitas sobre GOOGLE_CREDENTIALS', () => {
    clearEnv();
    process.env.GOOGLE_CREDENTIALS = JSON.stringify({
      web: {
        client_id: 'json-client',
        client_secret: 'json-secret',
        redirect_uris: ['http://json/callback'],
      },
    });
    process.env.GOOGLE_CLIENT_ID = 'env-client';
    process.env.GOOGLE_CLIENT_SECRET = 'env-secret';
    process.env.GOOGLE_REDIRECT_URI = 'http://env/callback';

    expect(getOAuthConfig()).toEqual({
      clientId: 'env-client',
      clientSecret: 'env-secret',
      redirectUri: 'http://env/callback',
    });
  });

  it('rejeita GOOGLE_CREDENTIALS inválido sem variáveis explícitas', () => {
    clearEnv();
    process.env.GOOGLE_CREDENTIALS = '{invalido';
    expect(() => getOAuthConfig()).toThrow('GOOGLE_CREDENTIALS inválido');
  });

  it('usa PICKER_API e PROJECT_NUMBER como fallback do Picker', () => {
    clearEnv();
    process.env.PICKER_API = 'api-key';
    process.env.PROJECT_NUMBER = '196659924614';
    process.env.APP_ID = 'projeto-sem-numero';

    expect(getPickerConfig()).toEqual({ apiKey: 'api-key', appId: '196659924614' });
  });

  it('prioriza GOOGLE_PICKER_API_KEY e GOOGLE_PICKER_APP_ID', () => {
    clearEnv();
    process.env.GOOGLE_PICKER_API_KEY = 'explicit-key';
    process.env.GOOGLE_PICKER_APP_ID = '123456789';
    process.env.PICKER_API = 'legacy-key';
    process.env.PROJECT_NUMBER = '999999999999';

    expect(getPickerConfig()).toEqual({ apiKey: 'explicit-key', appId: '123456789' });
  });

  it('retorna null quando o Picker não está configurado', () => {
    clearEnv();
    expect(getPickerConfig()).toBeNull();
  });
});
