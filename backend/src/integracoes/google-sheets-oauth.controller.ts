import { NextFunction, Response } from 'express';
import { AuthRequest } from '../types';
import {
  buildOAuthReturnUrl,
  completeGoogleOAuth,
  createPickerToken,
  disconnectGoogle,
  getConnectionStatus,
  getSpreadsheetTabs,
  getSyncHistory,
  saveConfiguration,
  selectSpreadsheet,
  startGoogleOAuth,
  synchronizeGoogleSheets,
  testConnection,
  unsupportedRoleError,
} from './google-sheets-oauth.service';
import { GoogleSheetsError } from './google-sheets.types';

function getUserId(req: AuthRequest): number {
  const usuarioId = req.user?.id;
  if (!usuarioId) {
    throw new GoogleSheetsError('Não autorizado', 401, 'UNAUTHORIZED');
  }
  return usuarioId;
}

function respondError(res: Response, error: unknown) {
  if (error instanceof GoogleSheetsError) {
    return res.status(error.status).json({ error: error.message, code: error.code });
  }
  console.error('[GoogleSheets] erro interno:', error instanceof Error ? error.name : 'unknown');
  return res.status(500).json({ error: 'Erro interno na integração Google Sheets', code: 'INTERNAL_ERROR' });
}

export function requireGoogleSheetsRole(req: AuthRequest, res: Response, next: NextFunction) {
  if (!req.user) {
    return res.status(401).json({ error: 'Não autorizado', code: 'UNAUTHORIZED' });
  }
  if (req.user.role !== 'PROFISSIONAL' && req.user.role !== 'FUNCIONARIO') {
    return respondError(res, unsupportedRoleError());
  }
  return next();
}

export async function obterStatus(req: AuthRequest, res: Response) {
  try {
    return res.json(await getConnectionStatus(getUserId(req)));
  } catch (error) {
    return respondError(res, error);
  }
}

export async function iniciarOAuth(req: AuthRequest, res: Response) {
  try {
    const url = await startGoogleOAuth(getUserId(req), req.tenantId ?? 'default');
    if (req.query.format === 'json') {
      return res.json({ url });
    }
    return res.redirect(302, url);
  } catch (error) {
    return respondError(res, error);
  }
}

export async function callbackOAuth(req: AuthRequest, res: Response) {
  const googleError = typeof req.query.error === 'string' ? req.query.error : '';
  if (googleError) {
    return res.redirect(302, buildOAuthReturnUrl({ code: googleError.replace(/[^a-zA-Z0-9_]/g, '').slice(0, 50) }));
  }

  try {
    await completeGoogleOAuth({
      code: typeof req.query.code === 'string' ? req.query.code : '',
      state: typeof req.query.state === 'string' ? req.query.state : '',
    });
    return res.redirect(302, buildOAuthReturnUrl({ connected: true }));
  } catch (error) {
    const normalized = error instanceof GoogleSheetsError
      ? error
      : new GoogleSheetsError('Erro ao conectar conta Google', 500, 'INTERNAL_ERROR');
    console.error('[GoogleSheets][OAuth] falha:', normalized.code);
    return res.redirect(302, buildOAuthReturnUrl({ code: normalized.code }));
  }
}

export async function gerarTokenPicker(req: AuthRequest, res: Response) {
  try {
    return res.json(await createPickerToken(getUserId(req)));
  } catch (error) {
    return respondError(res, error);
  }
}

export async function selecionarPlanilha(req: AuthRequest, res: Response) {
  try {
    return res.json(await selectSpreadsheet(getUserId(req), req.body?.spreadsheetId));
  } catch (error) {
    return respondError(res, error);
  }
}

export async function listarAbas(req: AuthRequest, res: Response) {
  try {
    return res.json(await getSpreadsheetTabs(getUserId(req)));
  } catch (error) {
    return respondError(res, error);
  }
}

export async function salvarConfiguracao(req: AuthRequest, res: Response) {
  try {
    return res.json(await saveConfiguration(getUserId(req), req.body));
  } catch (error) {
    return respondError(res, error);
  }
}

export async function testarConexao(req: AuthRequest, res: Response) {
  try {
    return res.json(await testConnection(getUserId(req)));
  } catch (error) {
    return respondError(res, error);
  }
}

export async function sincronizar(req: AuthRequest, res: Response) {
  try {
    return res.json(await synchronizeGoogleSheets(getUserId(req), req.tenantId ?? 'default'));
  } catch (error) {
    return respondError(res, error);
  }
}

export async function historico(req: AuthRequest, res: Response) {
  try {
    return res.json(await getSyncHistory(getUserId(req), req.query.limit));
  } catch (error) {
    return respondError(res, error);
  }
}

export async function desconectar(req: AuthRequest, res: Response) {
  try {
    await disconnectGoogle(getUserId(req));
    return res.json({ ok: true });
  } catch (error) {
    return respondError(res, error);
  }
}
