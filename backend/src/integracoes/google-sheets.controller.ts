import { Response } from 'express';
import { AuthRequest } from '../types';
import { exportarParaGoogleSheets } from './google-sheets.service';

export async function exportar(req: AuthRequest, res: Response) {
  const profissionalId = req.user?.id;
  if (!profissionalId) return res.status(401).json({ error: 'Não autorizado' });
  if (!['PROFISSIONAL', 'MASTER'].includes(req.user?.role ?? '')) {
    return res.status(403).json({ error: 'Apenas profissionais podem exportar dados clínicos' });
  }

  try {
    const result = await exportarParaGoogleSheets({
      profissionalId,
      tenantId: req.tenantId ?? 'default',
    });
    return res.status(200).json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Erro ao exportar para Google Sheets';
    const status = message.includes('não configurada') || message.includes('inválida') || message.includes('HTTPS') ? 503 : 502;
    return res.status(status).json({ error: message });
  }
}
