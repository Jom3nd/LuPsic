import { NextFunction, Response } from 'express';
import { AuthRequest } from '../types';
import { GoogleSheetsError } from '../integracoes/google-sheets.types';
import * as planilhasService from './planilhas.service';
import { PlanilhaError } from './planilhas.types';

function getUserId(req: AuthRequest): number {
  const usuarioId = req.user?.id;
  if (!usuarioId) {
    throw new PlanilhaError('Não autorizado', 401, 'UNAUTHORIZED');
  }
  return usuarioId;
}

function respondError(res: Response, error: unknown) {
  if (error instanceof PlanilhaError) {
    return res.status(error.status).json({ error: error.message, code: error.code });
  }
  if (error instanceof GoogleSheetsError) {
    return res.status(error.status).json({ error: error.message, code: error.code });
  }
  console.error('[Planilhas] erro interno:', error instanceof Error ? error.name : 'unknown');
  return res.status(500).json({ error: 'Erro interno ao processar planilhas', code: 'INTERNAL_ERROR' });
}

export function requirePlanilhasRole(req: AuthRequest, res: Response, next: NextFunction) {
  if (!req.user) {
    return res.status(401).json({ error: 'Não autorizado', code: 'UNAUTHORIZED' });
  }
  if (req.user.role !== 'PROFISSIONAL' && req.user.role !== 'FUNCIONARIO') {
    return res.status(403).json({
      error: 'Apenas profissionais e funcionários podem usar planilhas',
      code: 'FORBIDDEN_ROLE',
    });
  }
  return next();
}

export async function criarPlanilha(req: AuthRequest, res: Response) {
  try {
    const result = await planilhasService.createSpreadsheetForUser(getUserId(req), req.body?.titulo);
    return res.status(201).json(result);
  } catch (error) {
    return respondError(res, error);
  }
}

export async function exportarGoogle(req: AuthRequest, res: Response) {
  try {
    const result = await planilhasService.exportDataToGoogle(getUserId(req), req.body);
    return res.json(result);
  } catch (error) {
    return respondError(res, error);
  }
}

export async function importarGoogle(req: AuthRequest, res: Response) {
  try {
    const result = await planilhasService.previewGoogleSpreadsheet(
      getUserId(req),
      req.body?.spreadsheetId,
    );
    return res.json(result);
  } catch (error) {
    return respondError(res, error);
  }
}

export async function importarArquivo(req: AuthRequest, res: Response) {
  try {
    const filename = typeof req.query.filename === 'string' ? req.query.filename : '';
    if (!filename) {
      throw new PlanilhaError('Nome do arquivo não informado', 400, 'INVALID_FILENAME');
    }
    if (!Buffer.isBuffer(req.body)) {
      throw new PlanilhaError('Arquivo inválido', 400, 'INVALID_FILE');
    }
    const result = await planilhasService.previewSpreadsheetFile(
      getUserId(req),
      req.body,
      filename,
    );
    return res.json(result);
  } catch (error) {
    return respondError(res, error);
  }
}

export async function confirmarImportacao(req: AuthRequest, res: Response) {
  try {
    const result = await planilhasService.confirmSpreadsheetImport(getUserId(req), req.body);
    return res.json(result);
  } catch (error) {
    return respondError(res, error);
  }
}
