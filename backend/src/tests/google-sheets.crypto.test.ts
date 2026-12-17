import {
  decryptGoogleToken,
  encryptGoogleToken,
  generateOAuthState,
  hashOAuthState,
} from '../integracoes/google-sheets.crypto';

const TEST_KEY = Buffer.alloc(32, 7).toString('base64');

describe('Google Sheets token crypto', () => {
  const originalKey = process.env.GOOGLE_TOKEN_ENCRYPTION_KEY;

  beforeEach(() => {
    process.env.GOOGLE_TOKEN_ENCRYPTION_KEY = TEST_KEY;
  });

  afterAll(() => {
    if (originalKey === undefined) delete process.env.GOOGLE_TOKEN_ENCRYPTION_KEY;
    else process.env.GOOGLE_TOKEN_ENCRYPTION_KEY = originalKey;
  });

  it('criptografa e descriptografa refresh token com AES-256-GCM', () => {
    const encrypted = encryptGoogleToken('refresh-token-secreto');
    expect(encrypted).not.toContain('refresh-token-secreto');
    expect(encrypted.startsWith('v1.')).toBe(true);
    expect(decryptGoogleToken(encrypted)).toBe('refresh-token-secreto');
  });

  it('gera IVs diferentes para o mesmo token', () => {
    const first = encryptGoogleToken('token');
    const second = encryptGoogleToken('token');
    expect(first).not.toBe(second);
    expect(decryptGoogleToken(second)).toBe('token');
  });

  it('rejeita payload adulterado', () => {
    const encrypted = encryptGoogleToken('token');
    const tampered = encrypted.slice(0, -2) + (encrypted.endsWith('aa') ? 'bb' : 'aa');
    expect(() => decryptGoogleToken(tampered)).toThrow();
  });

  it('rejeita chave ausente ou inválida', () => {
    delete process.env.GOOGLE_TOKEN_ENCRYPTION_KEY;
    expect(() => encryptGoogleToken('token')).toThrow('Criptografia');
    process.env.GOOGLE_TOKEN_ENCRYPTION_KEY = 'curta';
    expect(() => encryptGoogleToken('token')).toThrow('32 bytes');
  });

  it('gera state aleatório e hash SHA-256 determinístico', () => {
    const first = generateOAuthState();
    const second = generateOAuthState();
    expect(first).not.toBe(second);
    expect(hashOAuthState(first)).toHaveLength(64);
    expect(hashOAuthState(first)).toBe(hashOAuthState(first));
  });
});
