import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto';
import { GoogleSheetsError } from './google-sheets.types';

const ENCRYPTION_VERSION = 'v1';
const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;

function getEncryptionKey(): Buffer {
  const raw = process.env.GOOGLE_TOKEN_ENCRYPTION_KEY?.trim();
  if (!raw) {
    throw new GoogleSheetsError('Criptografia da integração não configurada no backend', 503, 'CONFIG_ERROR');
  }

  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    return Buffer.from(raw, 'hex');
  }

  const decoded = Buffer.from(raw, 'base64');
  if (decoded.length === 32) {
    return decoded;
  }

  throw new GoogleSheetsError('GOOGLE_TOKEN_ENCRYPTION_KEY deve ter 32 bytes em base64 ou 64 caracteres hexadecimais', 503, 'CONFIG_ERROR');
}

export function encryptGoogleToken(token: string): string {
  const key = getEncryptionKey();
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  return [
    ENCRYPTION_VERSION,
    iv.toString('base64url'),
    tag.toString('base64url'),
    encrypted.toString('base64url'),
  ].join('.');
}

export function decryptGoogleToken(payload: string): string {
  try {
    const [version, ivEncoded, tagEncoded, dataEncoded] = payload.split('.');
    if (version !== ENCRYPTION_VERSION || !ivEncoded || !tagEncoded || !dataEncoded) {
      throw new Error('Formato inválido');
    }

    const key = getEncryptionKey();
    const iv = Buffer.from(ivEncoded, 'base64url');
    const tag = Buffer.from(tagEncoded, 'base64url');
    const data = Buffer.from(dataEncoded, 'base64url');

    if (iv.length !== IV_LENGTH || tag.length !== AUTH_TAG_LENGTH) {
      throw new Error('Formato inválido');
    }

    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch (error) {
    if (error instanceof GoogleSheetsError) throw error;
    throw new GoogleSheetsError('Não foi possível ler a credencial Google armazenada', 500, 'TOKEN_DECRYPT_ERROR');
  }
}

export function generateOAuthState(): string {
  return randomBytes(32).toString('base64url');
}

export function hashOAuthState(state: string): string {
  return createHash('sha256').update(state).digest('hex');
}
