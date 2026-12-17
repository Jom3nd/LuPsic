import axios, { AxiosError } from 'axios';
import { GOOGLE_SHEETS_SCOPES, GoogleSheetsError, type GoogleSheetTab } from './google-sheets.types';

const GOOGLE_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const GOOGLE_REVOKE_ENDPOINT = 'https://oauth2.googleapis.com/revoke';
const GOOGLE_TOKENINFO_ENDPOINT = 'https://oauth2.googleapis.com/tokeninfo';
const GOOGLE_SHEETS_API = 'https://sheets.googleapis.com/v4/spreadsheets';

interface GoogleOAuthConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

interface GoogleCredentialsWeb {
  client_id?: string;
  client_secret?: string;
  redirect_uris?: string[];
}

interface GoogleCredentialsJson {
  web?: GoogleCredentialsWeb;
}

interface GoogleTokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
  id_token?: string;
  scope?: string;
}

interface GoogleTokenInfo {
  aud?: string;
  iss?: string;
  exp?: string | number;
  email?: string;
  email_verified?: string | boolean;
  sub?: string;
}

export interface GoogleTokenResult {
  accessToken: string;
  refreshToken?: string;
  expiresIn: number;
  idToken?: string;
  scope?: string;
}

export interface GoogleAccountInfo {
  email: string;
  sub: string;
}

export interface GoogleSpreadsheetMetadata {
  spreadsheetName: string;
  tabs: GoogleSheetTab[];
}

function firstEnv(...names: string[]): string | undefined {
  for (const name of names) {
    const value = process.env[name]?.trim();
    if (value) return value;
  }
  return undefined;
}

function getGoogleWebCredentials(): GoogleCredentialsWeb | null {
  const raw = process.env.GOOGLE_CREDENTIALS?.trim();
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as GoogleCredentialsJson;
    return parsed?.web ?? null;
  } catch {
    throw new GoogleSheetsError('GOOGLE_CREDENTIALS inválido no backend', 503, 'CONFIG_ERROR');
  }
}

function requireGoogleConfigValue(value: string | undefined, names: string): string {
  if (!value) {
    throw new GoogleSheetsError(`${names} não configurada no backend`, 503, 'CONFIG_ERROR');
  }
  return value;
}

export function getOAuthConfig(): GoogleOAuthConfig {
  const credentials = getGoogleWebCredentials();
  const clientId = firstEnv('GOOGLE_CLIENT_ID') ?? credentials?.client_id?.trim();
  const clientSecret = firstEnv('GOOGLE_CLIENT_SECRET') ?? credentials?.client_secret?.trim();
  const redirectUri =
    firstEnv('GOOGLE_REDIRECT_URI') ??
    credentials?.redirect_uris?.find((uri) => typeof uri === 'string' && uri.trim())?.trim();

  return {
    clientId: requireGoogleConfigValue(clientId, 'GOOGLE_CLIENT_ID (ou GOOGLE_CREDENTIALS)'),
    clientSecret: requireGoogleConfigValue(clientSecret, 'GOOGLE_CLIENT_SECRET (ou GOOGLE_CREDENTIALS)'),
    redirectUri: requireGoogleConfigValue(redirectUri, 'GOOGLE_REDIRECT_URI (ou GOOGLE_CREDENTIALS)'),
  };
}

export function getPickerConfig(): { apiKey: string; appId: string } | null {
  const apiKey = firstEnv('GOOGLE_PICKER_API_KEY', 'PICKER_API');
  const legacyAppId = firstEnv('APP_ID');
  const appId =
    firstEnv('GOOGLE_PICKER_APP_ID', 'PROJECT_NUMBER') ??
    (legacyAppId && /^\d+$/.test(legacyAppId) ? legacyAppId : undefined);
  if (!apiKey || !appId) return null;
  return { apiKey, appId };
}

export function buildGoogleAuthUrl(state: string): string {
  const { clientId, redirectUri } = getOAuthConfig();
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: GOOGLE_SHEETS_SCOPES,
    access_type: 'offline',
    prompt: 'consent',
    state,
  });
  return `${GOOGLE_AUTH_ENDPOINT}?${params.toString()}`;
}

function toTokenResult(data: GoogleTokenResponse): GoogleTokenResult {
  if (!data?.access_token) {
    throw new GoogleSheetsError('Resposta inválida do Google OAuth', 502, 'GOOGLE_AUTH_ERROR');
  }
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresIn: Number(data.expires_in) || 3600,
    idToken: data.id_token,
    scope: data.scope,
  };
}

export async function exchangeGoogleCode(code: string): Promise<GoogleTokenResult> {
  const { clientId, clientSecret, redirectUri } = getOAuthConfig();
  try {
    const response = await axios.post<GoogleTokenResponse>(
      GOOGLE_TOKEN_ENDPOINT,
      new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      }).toString(),
      {
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        timeout: 15_000,
      },
    );
    return toTokenResult(response.data);
  } catch (error) {
    if (error instanceof GoogleSheetsError) throw error;
    if (axios.isAxiosError(error) && error.response?.data?.error === 'invalid_grant') {
      throw new GoogleSheetsError('Código de autorização Google inválido ou expirado', 400, 'INVALID_OAUTH_CODE');
    }
    throw toGoogleNetworkError(error, 'Não foi possível concluir a autenticação com o Google');
  }
}

export async function verifyGoogleIdToken(idToken: string): Promise<GoogleAccountInfo> {
  const { clientId } = getOAuthConfig();
  if (!idToken) {
    throw new GoogleSheetsError('Conta Google não identificada', 400, 'INVALID_GOOGLE_ACCOUNT');
  }

  let info: GoogleTokenInfo;
  try {
    const response = await axios.get<GoogleTokenInfo>(GOOGLE_TOKENINFO_ENDPOINT, {
      params: { id_token: idToken },
      timeout: 10_000,
    });
    info = response.data;
  } catch (error) {
    if (axios.isAxiosError(error) && error.response?.status && error.response.status < 500) {
      throw new GoogleSheetsError('Não foi possível validar a conta Google', 400, 'INVALID_GOOGLE_ACCOUNT');
    }
    throw toGoogleNetworkError(error, 'Não foi possível validar a conta Google');
  }

  const validIssuer = info.iss === 'accounts.google.com' || info.iss === 'https://accounts.google.com';
  const verified = info.email_verified === true || info.email_verified === 'true';
  const expiresAt = Number(info.exp);
  if (
    info.aud !== clientId ||
    !validIssuer ||
    !verified ||
    !info.email ||
    !info.sub ||
    !Number.isFinite(expiresAt) ||
    expiresAt * 1000 <= Date.now()
  ) {
    throw new GoogleSheetsError('Não foi possível validar a conta Google', 400, 'INVALID_GOOGLE_ACCOUNT');
  }

  return { email: info.email, sub: info.sub };
}

export async function refreshGoogleAccessToken(
  refreshToken: string,
): Promise<{ accessToken: string; expiresIn: number; scope?: string }> {
  const { clientId, clientSecret } = getOAuthConfig();
  try {
    const response = await axios.post<GoogleTokenResponse>(
      GOOGLE_TOKEN_ENDPOINT,
      new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: refreshToken,
        grant_type: 'refresh_token',
      }).toString(),
      {
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        timeout: 15_000,
      },
    );
    const result = toTokenResult(response.data);
    return { accessToken: result.accessToken, expiresIn: result.expiresIn, scope: result.scope };
  } catch (error) {
    if (error instanceof GoogleSheetsError) throw error;
    if (axios.isAxiosError(error) && error.response?.data?.error === 'invalid_grant') {
      throw new GoogleSheetsError('Autorização Google expirada. Reconecte sua conta.', 409, 'REAUTH_REQUIRED');
    }
    throw toGoogleNetworkError(error, 'Não foi possível renovar a autorização Google');
  }
}

export async function revokeGoogleToken(token: string): Promise<void> {
  try {
    await axios.post(GOOGLE_REVOKE_ENDPOINT, new URLSearchParams({ token }).toString(), {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      timeout: 10_000,
    });
  } catch {
    // A revogação remota é tentada, mas a remoção local não depende dela.
  }
}

function toGoogleNetworkError(error: unknown, fallbackMessage: string): GoogleSheetsError {
  if (error instanceof GoogleSheetsError) return error;
  if (axios.isAxiosError(error)) {
    const retryAfterHeader = error.response?.headers?.['retry-after'];
    const retryAfterSeconds = typeof retryAfterHeader === 'string' ? Number(retryAfterHeader) : NaN;
    const retryAfterMs = Number.isFinite(retryAfterSeconds) ? retryAfterSeconds * 1000 : undefined;
    return new GoogleSheetsError(
      fallbackMessage,
      502,
      'GOOGLE_NETWORK_ERROR',
      !error.response || error.response.status >= 500 || error.response.status === 429,
      retryAfterMs,
    );
  }
  return new GoogleSheetsError(fallbackMessage, 502, 'GOOGLE_NETWORK_ERROR', false);
}

function handleSheetsApiError(error: unknown): never {
  if (error instanceof GoogleSheetsError) throw error;
  if (!axios.isAxiosError(error)) {
    throw new GoogleSheetsError('Falha ao comunicar com o Google Sheets', 502, 'GOOGLE_SHEETS_ERROR');
  }

  const axiosError = error as AxiosError<{
    error?: {
      message?: string;
      status?: string;
      details?: Array<{ reason?: string }>;
    };
  }>;
  const status = axiosError.response?.status;
  const googleError = axiosError.response?.data?.error;
  const googleMessage = googleError?.message ?? '';
  const scopeInsufficient =
    googleError?.details?.some((detail) => detail?.reason === 'ACCESS_TOKEN_SCOPE_INSUFFICIENT') ||
    /insufficient authentication scopes/i.test(googleMessage);
  const retryAfterHeader = axiosError.response?.headers?.['retry-after'];
  const retryAfterSeconds = typeof retryAfterHeader === 'string' ? Number(retryAfterHeader) : NaN;
  const retryAfterMs = Number.isFinite(retryAfterSeconds) ? retryAfterSeconds * 1000 : undefined;

  if (!status) {
    throw new GoogleSheetsError('Falha de conexão com o Google Sheets', 502, 'GOOGLE_NETWORK_ERROR', true);
  }
  if (status === 401) {
    throw new GoogleSheetsError('Autorização Google expirada. Reconecte sua conta.', 409, 'REAUTH_REQUIRED');
  }
  if (status === 403 && scopeInsufficient) {
    throw new GoogleSheetsError(
      'Sua conexão Google não concedeu acesso às planilhas. Reconecte sua conta e autorize o acesso ao Google Drive.',
      409,
      'REAUTH_REQUIRED',
    );
  }
  if (status === 403) {
    throw new GoogleSheetsError('Sem permissão para acessar a planilha selecionada', 403, 'GOOGLE_PERMISSION_DENIED');
  }
  if (status === 404) {
    throw new GoogleSheetsError('Planilha não encontrada ou sem permissão de acesso', 404, 'SPREADSHEET_NOT_FOUND');
  }
  if (status === 429) {
    throw new GoogleSheetsError('Limite de requisições do Google Sheets atingido. Tente novamente em instantes.', 429, 'GOOGLE_RATE_LIMITED', true, retryAfterMs);
  }
  if (status >= 500) {
    throw new GoogleSheetsError('Google Sheets temporariamente indisponível', 502, 'GOOGLE_UNAVAILABLE', true, retryAfterMs);
  }
  if (status === 400 && /Unable to parse range|not found/i.test(googleMessage)) {
    throw new GoogleSheetsError('A aba selecionada não foi encontrada na planilha', 409, 'TAB_NOT_FOUND');
  }
  if (status === 400) {
    throw new GoogleSheetsError('Requisição inválida ao Google Sheets', 502, 'GOOGLE_BAD_REQUEST');
  }
  throw new GoogleSheetsError('Falha ao comunicar com o Google Sheets', 502, 'GOOGLE_SHEETS_ERROR');
}

export async function fetchSpreadsheetMetadata(
  accessToken: string,
  spreadsheetId: string,
): Promise<GoogleSpreadsheetMetadata> {
  try {
    const response = await axios.get<{
      properties?: { title?: string };
      sheets?: Array<{ properties?: { sheetId?: number; title?: string; index?: number } }>;
    }>(`${GOOGLE_SHEETS_API}/${encodeURIComponent(spreadsheetId)}`, {
      params: { fields: 'properties.title,sheets.properties(sheetId,title,index)' },
      headers: { Authorization: `Bearer ${accessToken}` },
      timeout: 15_000,
    });

    const tabs: GoogleSheetTab[] = (response.data.sheets ?? [])
      .map((sheet) => ({
        sheetId: Number(sheet.properties?.sheetId),
        title: String(sheet.properties?.title ?? ''),
        index: Number(sheet.properties?.index ?? 0),
      }))
      .filter((tab) => Number.isInteger(tab.sheetId) && tab.title.length > 0)
      .sort((a, b) => a.index - b.index);

    return {
      spreadsheetName: String(response.data.properties?.title ?? 'Planilha sem nome'),
      tabs,
    };
  } catch (error) {
    handleSheetsApiError(error);
  }
}

export async function fetchSheetValues(
  accessToken: string,
  spreadsheetId: string,
  range: string,
): Promise<unknown[][]> {
  try {
    const response = await axios.get<{ values?: unknown[][] }>(
      `${GOOGLE_SHEETS_API}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}`,
      {
        params: { majorDimension: 'ROWS', valueRenderOption: 'FORMATTED_VALUE' },
        headers: { Authorization: `Bearer ${accessToken}` },
        timeout: 20_000,
      },
    );
    return Array.isArray(response.data.values) ? response.data.values : [];
  } catch (error) {
    if (axios.isAxiosError(error) && error.response?.status === 404) {
      throw new GoogleSheetsError('Planilha ou aba não encontrada', 409, 'TAB_NOT_FOUND');
    }
    handleSheetsApiError(error);
  }
}

export async function batchUpdateSheetValues(
  accessToken: string,
  spreadsheetId: string,
  data: Array<{ range: string; values: unknown[][] }>,
): Promise<void> {
  if (data.length === 0) return;
  try {
    await axios.post(
      `${GOOGLE_SHEETS_API}/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`,
      { valueInputOption: 'RAW', data },
      {
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        timeout: 30_000,
      },
    );
  } catch (error) {
    handleSheetsApiError(error);
  }
}

export async function appendSheetValues(
  accessToken: string,
  spreadsheetId: string,
  range: string,
  values: unknown[][],
): Promise<void> {
  if (values.length === 0) return;
  try {
    await axios.post(
      `${GOOGLE_SHEETS_API}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}:append`,
      { values },
      {
        params: { valueInputOption: 'RAW', insertDataOption: 'INSERT_ROWS' },
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        timeout: 30_000,
      },
    );
  } catch (error) {
    handleSheetsApiError(error);
  }
}

function parseSpreadsheetTabs(
  sheets: Array<{ properties?: { sheetId?: number; title?: string; index?: number } }> | undefined,
): GoogleSheetTab[] {
  return (sheets ?? [])
    .map((sheet) => ({
      sheetId: Number(sheet.properties?.sheetId),
      title: String(sheet.properties?.title ?? ''),
      index: Number(sheet.properties?.index ?? 0),
    }))
    .filter((tab) => Number.isInteger(tab.sheetId) && tab.title.length > 0)
    .sort((a, b) => a.index - b.index);
}

function spreadsheetUrl(spreadsheetId: string, value: unknown): string {
  return typeof value === 'string' && value.trim()
    ? value.trim()
    : `https://docs.google.com/spreadsheets/d/${encodeURIComponent(spreadsheetId)}/edit`;
}

function normalizeSheetTitles(sheetTitles: string[]): string[] {
  const titles: string[] = [];
  const seen = new Set<string>();
  for (const raw of sheetTitles) {
    const title = String(raw ?? '').trim().slice(0, 100);
    if (!title || seen.has(title.toLowerCase())) continue;
    seen.add(title.toLowerCase());
    titles.push(title);
  }
  return titles;
}

export async function createGoogleSpreadsheet(
  accessToken: string,
  title: string,
  sheetTitles: string[],
): Promise<{ spreadsheetId: string; spreadsheetName: string; spreadsheetUrl: string; tabs: GoogleSheetTab[] }> {
  const titles = normalizeSheetTitles(sheetTitles);
  try {
    const response = await axios.post<{
      spreadsheetId?: string;
      spreadsheetUrl?: string;
      properties?: { title?: string };
      sheets?: Array<{ properties?: { sheetId?: number; title?: string; index?: number } }>;
    }>(
      GOOGLE_SHEETS_API,
      {
        properties: { title },
        ...(titles.length > 0 ? { sheets: titles.map((sheetTitle) => ({ properties: { title: sheetTitle } })) } : {}),
      },
      {
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        timeout: 20_000,
      },
    );

    const spreadsheetId = String(response.data.spreadsheetId ?? '').trim();
    if (!spreadsheetId) {
      throw new GoogleSheetsError('Resposta inválida ao criar planilha no Google Sheets', 502, 'GOOGLE_SHEETS_ERROR');
    }

    return {
      spreadsheetId,
      spreadsheetName: String(response.data.properties?.title ?? title),
      spreadsheetUrl: spreadsheetUrl(spreadsheetId, response.data.spreadsheetUrl),
      tabs: parseSpreadsheetTabs(response.data.sheets),
    };
  } catch (error) {
    handleSheetsApiError(error);
  }
}

export async function ensureGoogleSpreadsheetTabs(
  accessToken: string,
  spreadsheetId: string,
  sheetTitles: string[],
): Promise<GoogleSpreadsheetMetadata> {
  const titles = normalizeSheetTitles(sheetTitles);
  const metadata = await fetchSpreadsheetMetadata(accessToken, spreadsheetId);
  const existing = new Set(metadata.tabs.map((tab) => tab.title.toLowerCase()));
  const missing = titles.filter((title) => !existing.has(title.toLowerCase()));
  if (missing.length === 0) return metadata;

  try {
    await axios.post(
      `${GOOGLE_SHEETS_API}/${encodeURIComponent(spreadsheetId)}:batchUpdate`,
      {
        requests: missing.map((title) => ({ addSheet: { properties: { title } } })),
      },
      {
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        timeout: 20_000,
      },
    );
  } catch (error) {
    handleSheetsApiError(error);
  }

  return fetchSpreadsheetMetadata(accessToken, spreadsheetId);
}

export async function clearSheetValues(
  accessToken: string,
  spreadsheetId: string,
  range: string,
): Promise<void> {
  try {
    await axios.post(
      `${GOOGLE_SHEETS_API}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}:clear`,
      {},
      {
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        timeout: 20_000,
      },
    );
  } catch (error) {
    handleSheetsApiError(error);
  }
}
